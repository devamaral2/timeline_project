import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { sql } from "@repo/sqlite";
import { getJobsEnv } from "../../config/env";
import { JobsService } from "../../infrastructure/jobs/jobs.service";
import { PiAgentExecutor } from "../../infrastructure/pi/pi-agent-executor";
import { PiFoodParsingGateway } from "../../infrastructure/pi/pi-food-parsing.gateway";
import { callTool, say, ScriptedPiProvider } from "../../infrastructure/pi/testing/scripted-pi-provider";
import { SqliteAgentSessionStore } from "../../infrastructure/persistence/agent-sessions/sqlite-agent-session.store";
import { SqliteEntityBatchWriter } from "../../infrastructure/persistence/agent-batch/sqlite-entity-batch-writer";
import { SqliteScopedSqlQuery } from "../../infrastructure/persistence/agent-sql/sqlite-scoped-sql.query";
import { SqliteWorkoutCatalog } from "../../infrastructure/persistence/artifacts/sqlite-workout.catalog";
import { SqliteArtifactRepository } from "../../infrastructure/persistence/artifacts/repositories/sqlite-artifact.repository";
import { SqliteJobStore } from "../../infrastructure/persistence/jobs/sqlite-job.store";
import { SqliteProjectQuery } from "../../infrastructure/persistence/projects/sqlite-project.query";
import { SqliteRecurrenceRepository } from "../../infrastructure/persistence/recurrences/repositories/sqlite-recurrence.repository";
import { SqliteCandidateQuery } from "../../infrastructure/persistence/requests/sqlite-candidate.query";
import { SqliteRequestStore } from "../../infrastructure/persistence/requests/sqlite-request.store";
import { SqliteTaskRepository } from "../../infrastructure/persistence/tasks/repositories/sqlite-task.repository";
import { createSqliteTestContext, type SqliteTestContext } from "../../infrastructure/persistence/testing/sqlite-test-context";
import { ArtifactBuilder } from "../artifacts/services/artifact-builder.service";
import { GenerateFoodUseCase } from "../artifacts/generate-food.usecase";
import { CreateTaskUseCase } from "../tasks/create-task.usecase";
import { loadAgentProfile } from "../agents/agent-profile";
import { ToolCatalog } from "../agents/agent-tool";
import { ScriptedWebSearch } from "../agents/testing/scripted-web-search";
import { applyChangesTool } from "../agents/tools/apply-changes.tool";
import { queryEntitiesTool } from "../agents/tools/query-entities.tool";
import { fetchPageTool, webSearchTool } from "../agents/tools/web.tool";
import { ChatTitleWorker } from "./chat-title-worker";
import { EntityChangeApplier } from "./entity-change-applier";
import { HermesTurnWorker } from "./hermes-turn-worker";
import { ModelTurnWorker } from "./model-turn-worker";
import { RequestAgentRunner } from "./request-agent-runner";
import { RequestDispatcher } from "./request-dispatcher";
import { RequestEditTargetWorker } from "./request-edit-target-worker";
import { RequestEditWorker } from "./request-edit-worker";
import { RequestEntityWorker } from "./request-entity-worker";
import { RequestFinalizer } from "./request-finalizer";
import { RequestOperations } from "./request-operations";
import { RequestProfileWorker } from "./request-profile-worker";
import { RequestQueryWorker } from "./request-query-worker";
import { uiConfig } from "./request-config";
import type { DispatchRoute } from "./request-steps";
import { RequestTargetEditWorker } from "./request-target-edit-worker";
import { dispatchAnswers, entityAnswer, FakeAgentFiles, scriptedJev, ScriptedStructuredGateway } from "./testing/request-test-kit";
import { VoiceTaskWorker } from "./voice-task-worker";

/**
 * O agente de refeicoes (spec #321, ticket #323) de ponta a ponta: a fila e o SQLite sao de verdade, o JEV, o modelo
 * (um provedor roteirizado dentro do pi) e a busca na internet (`ScriptedWebSearch`) sao combinados. Com a pergunta
 * `meal`, o pedido vai ao perfil `refeicoes`; a geracao do alimento e o `food-edit` passam pelo mesmo perfil.
 */

let ctx: SqliteTestContext;
let jobs: JobsService;
let operations: RequestOperations;
let createTask: CreateTaskUseCase;
let artifacts: SqliteArtifactRepository;
let route: DispatchRoute | undefined = "meal";
const provider = new ScriptedPiProvider();
const web = new ScriptedWebSearch();
const gateway = new ScriptedStructuredGateway();
const actor = { userId: "user-1" };

const TODAY = new Date().toISOString().slice(0, 10);
const iso = (hour: number) => `${TODAY}T${String(hour).padStart(2, "0")}:00:00-03:00`;
const meal = (name: string, foods: string, foodName: string | null = null) => ({
  name, kind: "meal", status: null, priority: null, longRunning: false, startedAt: iso(12), estimatedFinishAt: null,
  description: null, tags: [], subtaskOf: null, foods, foodName,
});
const { query: _query, ...noQuery } = entityAnswer();
const changes = (over: Partial<typeof noQuery> = {}) => ({ ...noQuery, ...over });

/** O que o agente devolve na estimativa de um alimento: os itens e a receita, em JSON. */
const estimate = (food: string, kcal: number) => JSON.stringify({
  items: [{
    food, portion: "1 unidade", approximateWeightGrams: 130, caloriesKcal: kcal,
    macronutrients: { carbohydratesGrams: 30, proteinsGrams: 10, totalFatGrams: 14, fiberGrams: 2 },
  }],
  recipe: { source: "model", servings: 1, prepTimeMinutes: 40, ingredients: [{ name: "Massa", quantity: "100 g" }], steps: ["Prepare a massa.", "Frite."] },
});

const COXINHA = "https://tabela.example.com/coxinha";
const searchHits = [
  { title: "Coxinha de frango: calorias", url: COXINHA, snippet: "Uma coxinha de frango (130 g) tem cerca de 330 kcal." },
  { title: "Outra", url: "https://outra.example.com/x", snippet: "…" },
];

async function rows<T extends Record<string, unknown> = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const { rows: found } = await ctx.db.execute<Record<string, unknown>>(sql.unsafe(text, params));
  return found as T[];
}

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  const database = ctx.database;
  const env = getJobsEnv({ AI_JOBS_LEASE_MS: "60000", AI_JOBS_MAX_ATTEMPTS: "1", AI_JOBS_CONCURRENCY: "4" });
  jobs = new JobsService(new SqliteJobStore(database, env.AI_JOBS_LEASE_MS, env.AI_JOBS_MAX_ATTEMPTS), env);
  const tasks = new SqliteTaskRepository(ctx.db);
  artifacts = new SqliteArtifactRepository(ctx.db);
  const repositories = { tasks, artifacts, recurrences: new SqliteRecurrenceRepository(ctx.db) };
  const artifactBuilder = new ArtifactBuilder(new SqliteWorkoutCatalog(ctx.db));
  const batchWriter = new SqliteEntityBatchWriter(ctx.db);
  createTask = new CreateTaskUseCase(tasks, artifacts, artifactBuilder, batchWriter);
  const store = new SqliteRequestStore(database);
  const scoped = new SqliteScopedSqlQuery(ctx.db);
  const projects = new SqliteProjectQuery(ctx.db);
  const runner = new RequestAgentRunner(gateway, { thoughts: store, reasoning: "low" });

  const applier = new EntityChangeApplier({ batchWriter, repositories, createTask, projects });
  const catalog = new ToolCatalog([
    queryEntitiesTool(scoped), applyChangesTool(applier, store), webSearchTool(web), fetchPageTool(web),
  ]);
  const executor = new PiAgentExecutor({
    sessions: new SqliteAgentSessionStore(database), catalog, keys: { openrouter: "test-key" }, configureRuntime: provider.configureRuntime,
  });
  const foodParsing = new PiFoodParsingGateway({ executor, profile: () => loadAgentProfile("refeicoes") });

  const deps = { store, runner, batchWriter, repositories, createTask };
  operations = new RequestOperations(jobs, store, {
    dispatcher: new RequestDispatcher(store, scriptedJev(() => dispatchAnswers(route)).client, {
      candidates: new SqliteCandidateQuery(database), entityProfile: true, mealProfile: true,
    }),
    entity: new RequestEntityWorker({ ...deps, sql: scoped, projects }),
    edit: new RequestEditWorker(deps),
    query: new RequestQueryWorker({ store, runner, sql: scoped, projects }),
    finalizer: new RequestFinalizer({ store, runner }),
    editTarget: new RequestEditTargetWorker({
      store, repositories, files: new FakeAgentFiles(), failureText: (code) => uiConfig.targetFailed[code],
    }),
    targetEdit: new RequestTargetEditWorker({ ...deps, foodParsing, artifactBuilder, files: new FakeAgentFiles() }),
    hermes: new HermesTurnWorker(store, { chat: async () => { throw new Error("sem Hermes"); } }),
    model: new ModelTurnWorker(store, { chat: async () => { throw new Error("sem modelo"); } }),
    voice: new VoiceTaskWorker({ store, parsing: { parseCommand: async () => { throw new Error("sem voz"); } }, createTask, batchWriter }),
    title: new ChatTitleWorker({ store, runner }),
    food: new GenerateFoodUseCase(artifacts, foodParsing),
    profile: new RequestProfileWorker({ store, executor, profile: (name) => loadAgentProfile(name), projects }),
  });
  operations.startHandlers();
}, 120000);

beforeEach(async () => {
  await ctx.reset();
  gateway.outputs.clear();
  gateway.outputs.set("chat_title", { title: "Título do agente" });
  gateway.calls.length = 0;
  gateway.failure = undefined;
  route = "meal";
  web.reset();
  web.results = searchHits;
  web.pages.set(COXINHA, { url: COXINHA, title: "Coxinha de frango", markdown: "# Coxinha de frango\n\n130 g: 330 kcal, 14 g de gordura." });
  provider.script();
});

afterAll(async () => {
  await ctx?.stop();
});

/** A fila unica entregando os jobs ate nao sobrar nenhum pronto. Devolve os tipos, na ordem. */
async function drain(): Promise<string[]> {
  for (let round = 0; round < 50; round += 1) {
    await jobs.tick();
    await jobs.idle();
    const pending = await rows("SELECT 1 FROM jobs WHERE status IN ('queued', 'running') AND available_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now') LIMIT 1");
    if (pending.length === 0) break;
  }
  return (await rows<{ kind: string }>("SELECT kind FROM jobs ORDER BY created_at, id")).map((row) => row.kind);
}

const lastMessages = () => provider.requests.at(-1)?.messages.join("\n") ?? "";
const humanTasks = async () => (await rows("SELECT name FROM tasks WHERE actor = 'human' ORDER BY name")).map((row) => row.name);

test("o perfil refeicoes enxerga exatamente as quatro ferramentas e nenhuma do pi nem do disco", async () => {
  provider.script(say("Nada a registrar."));
  await operations.start({ userId: "user-1", text: "quantas calorias tem uma coxinha?" }, actor);
  await drain();

  expect(provider.requests).toHaveLength(1);
  expect([...(provider.requests[0]?.tools ?? [])].sort()).toEqual(["apply_changes", "fetch_page", "query_entities", "web_search"]);
  expect(provider.requests[0]?.systemPrompt).toContain("agente de REFEIÇÕES");
  expect(provider.requests[0]?.systemPrompt).not.toContain("AGENTS.md");
});

test("registrar: busca as calorias, le a pagina e grava a refeicao com o alimento ligado, citando a fonte", async () => {
  provider.script(
    callTool("web_search", { query: "calorias coxinha de frango" }),
    callTool("fetch_page", { url: COXINHA }),
    callTool("apply_changes", changes({ tasks: [meal("Almoço", "1 coxinha de frango (130 g), cerca de 330 kcal", "Coxinha")] })),
    say(`Registrei a coxinha: cerca de 330 kcal.\nFonte: Coxinha de frango: calorias — ${COXINHA}`),
    // A geracao do alimento da refeicao: o mesmo perfil, agora com a estimativa em JSON.
    say(estimate("Coxinha de frango", 330)),
  );

  const requestId = await operations.start({ userId: "user-1", text: "comi uma coxinha no almoço" }, actor);
  const ran = await drain();

  expect(ran).toContain("food-generation");
  expect(web.searches).toEqual(["calorias coxinha de frango"]);
  expect(web.fetched).toEqual([COXINHA]);
  const view = await operations.view(requestId, actor);
  expect(view).toMatchObject({ status: "completed", agent: "refeicoes" });
  expect(view.steps.map((step) => [step.agent, step.status])).toEqual([["refeicoes", "completed"]]);
  expect(view.message).toContain(COXINHA);
  const task = view.entities.find((entity) => entity.kind === "task");
  const food = view.entities.find((entity) => entity.kind === "artifact");
  expect(task).toMatchObject({ name: "Coxinha", operation: "create", linkedTo: [{ kind: "artifact", id: food?.id }] });
  expect(food).toMatchObject({ artifactType: "food", operation: "create", linkedTo: [{ kind: "task", id: task?.id }] });
  expect((await rows("SELECT kind FROM tasks WHERE id = $1", [task?.id]))[0]?.kind).toBe("meal");

  // O alimento nasceu pendente e o perfil o estimou: itens, calorias e receita.
  const data = (await artifacts.findById(food?.id as string))?.data as { generation: { status: string }; totals: { totalCaloriesKcal: number }; recipe?: { steps: string[] } };
  expect(data.generation.status).toBe("completed");
  expect(data.totals.totalCaloriesKcal).toBe(330);
  expect(data.recipe?.steps).toEqual(["Prepare a massa.", "Frite."]);
});

test("a pagina lida entra na resposta como fonte, mesmo que o agente esqueca de citar", async () => {
  provider.script(
    callTool("fetch_page", { url: COXINHA }),
    callTool("apply_changes", changes({ tasks: [meal("Almoço", "1 coxinha", "Coxinha")] })),
    say("Registrei a coxinha."),
    say(estimate("Coxinha de frango", 330)),
  );
  const requestId = await operations.start({ userId: "user-1", text: "comi uma coxinha" }, actor);
  await drain();

  const message = (await operations.view(requestId, actor)).message;
  expect(message).toContain("Registrei a coxinha.");
  expect(message).toContain(COXINHA);
});

test("perguntar calorias responde com a fonte e nao grava nada", async () => {
  provider.script(
    callTool("web_search", { query: "calorias coxinha" }),
    say(`Uma coxinha de frango tem cerca de 330 kcal.\nFonte: Coxinha de frango: calorias — ${COXINHA}`),
  );
  const requestId = await operations.start({ userId: "user-1", text: "quantas calorias tem uma coxinha?" }, actor);
  const ran = await drain();

  const view = await operations.view(requestId, actor);
  expect(view).toMatchObject({ status: "completed", agent: "refeicoes", entities: [] });
  expect(view.message).toContain("330 kcal");
  expect(view.message).toContain(COXINHA);
  expect(await humanTasks()).toEqual([]);
  expect(await rows("SELECT 1 FROM artifacts WHERE user_id = 'user-1'")).toEqual([]);
  expect(ran).not.toContain("food-generation");
  expect(lastMessages()).toContain("Coxinha de frango: calorias");
});

test("sem busca neste ambiente o agente le o motivo e responde assim mesmo", async () => {
  web.unavailable = true;
  provider.script(callTool("web_search", { query: "calorias coxinha" }), say("Sem a internet agora: uma coxinha tem cerca de 300 kcal (estimativa, sem fonte)."));
  const requestId = await operations.start({ userId: "user-1", text: "quantas calorias tem uma coxinha?" }, actor);
  await drain();

  expect(lastMessages()).toContain("A busca na internet não está ligada");
  expect(await operations.view(requestId, actor)).toMatchObject({ status: "completed", agent: "refeicoes", message: expect.stringContaining("estimativa") });
});

test("fetch_page recusa o que nao e uma pagina publica e nada sai do servidor", async () => {
  provider.script(
    callTool("fetch_page", { url: "http://169.254.169.254/latest/meta-data" }),
    callTool("fetch_page", { url: "file:///etc/passwd" }),
    say("Não consegui ler."),
  );
  await operations.start({ userId: "user-1", text: "quantas calorias tem uma coxinha?" }, actor);
  await drain();

  expect(web.fetched).toEqual([]);
  expect(lastMessages()).toContain("Recusado");
});

test("a refeicao do formulario recebe calorias e receita do perfil, sem criar outra tarefa", async () => {
  provider.script(
    callTool("web_search", { query: "calorias de lasanha de carne" }),
    say(estimate("Lasanha de carne", 520)),
  );
  const created = await createTask.execute(
    { kind: "meal", name: "Jantar", artifacts: [{ type: "food", data: { inputText: "uma porção de lasanha de carne" } }] },
    actor,
  );
  await drain();

  expect(web.searches).toEqual(["calorias de lasanha de carne"]);
  expect(provider.requests[0]?.messages.join("\n")).toContain("uma porção de lasanha de carne");
  const [food] = await rows<{ id: string }>("SELECT id FROM artifacts WHERE type = 'food'");
  const data = (await artifacts.findById(food?.id as string))?.data as { generation: { status: string }; totals: { totalCaloriesKcal: number }; items: unknown[]; recipe?: unknown };
  expect(data).toMatchObject({ generation: { status: "completed" }, totals: { totalCaloriesKcal: 520 } });
  expect(data.items).toHaveLength(1);
  expect(data.recipe).toBeDefined();
  // So a tarefa do formulario existe: a estimativa nao grava nada pelo agente.
  expect(created).toBeDefined();
  expect(await humanTasks()).toEqual(["Jantar"]);
});

test("na estimativa do alimento o apply_changes e recusado e nada e gravado", async () => {
  provider.script(
    callTool("apply_changes", changes({ tasks: [meal("Intruso", "outra refeição")] })),
    say(estimate("Lasanha de carne", 520)),
  );
  await createTask.execute({ kind: "meal", name: "Jantar", artifacts: [{ type: "food", data: { inputText: "lasanha" } }] }, actor);
  await drain();

  expect(lastMessages()).toContain("Nada foi gravado");
  expect(await humanTasks()).toEqual(["Jantar"]);
});

test("uma resposta que nao e a estimativa em JSON falha a geracao, sem gravar numeros inventados", async () => {
  provider.script(say("Uma lasanha tem muitas calorias."));
  await createTask.execute({ kind: "meal", name: "Jantar", artifacts: [{ type: "food", data: { inputText: "lasanha" } }] }, actor);
  await drain();

  const [food] = await rows<{ id: string }>("SELECT id FROM artifacts WHERE type = 'food'");
  const data = (await artifacts.findById(food?.id as string))?.data as { generation: { status: string }; items: unknown[] };
  expect(data.generation.status).toBe("failed");
  expect(data.items).toEqual([]);
});

test("food-edit: o texto novo do alimento e reestimado pelo perfil refeicoes", async () => {
  provider.script(say(estimate("Arroz e ovos", 410)));
  await createTask.execute({ kind: "meal", name: "Almoço", artifacts: [{ type: "food", data: { inputText: "arroz" } }] }, actor);
  // A primeira geracao do alimento ja consumiu o roteiro: refaz o roteiro para a edicao.
  await drain();
  const [food] = await rows<{ id: string }>("SELECT id FROM artifacts WHERE type = 'food'");

  provider.script(callTool("web_search", { query: "calorias arroz e 2 ovos" }), say(estimate("Arroz e 2 ovos", 520)));
  gateway.outputs.set("food_edit", { edits: [{ id: food?.id, name: null, description: "Arroz e 2 ovos", tags: null }] });
  const requestId = await operations.startEdit({ userId: "user-1", text: "acrescenta 2 ovos", entityType: "food_artifact", entityId: food?.id as string }, actor);
  await drain();

  expect(await operations.view(requestId, actor)).toMatchObject({ status: "completed" });
  expect(web.searches).toEqual(["calorias arroz e 2 ovos"]);
  const data = (await artifacts.findById(food?.id as string))?.data as { description: string; totals: { totalCaloriesKcal: number } };
  expect(data).toMatchObject({ description: "Arroz e 2 ovos", totals: { totalCaloriesKcal: 520 } });
});
