import type { AgentTraceDto, ModelSelection } from "@repo/contracts";
import { ulid } from "ulid";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { getJobsEnv } from "../../config/env";
import { Artifact, ProjectNotFoundError, type FoodData } from "../../domain";
import type { ClaudeCodeTurnInput } from "../../infrastructure/claude-code/claude-code-agent";
import { ModelRequestError } from "../../infrastructure/model-agent/model-agent";
import { HermesRequestError, HermesRunInterruptedError, type HermesChatInput } from "../../infrastructure/hermes/hermes.client";
import { JobsService } from "../../infrastructure/jobs/jobs.service";
import { SqliteEntityBatchWriter } from "../../infrastructure/persistence/agent-batch/sqlite-entity-batch-writer";
import { SqliteScopedSqlQuery } from "../../infrastructure/persistence/agent-sql/sqlite-scoped-sql.query";
import { SqliteWorkoutCatalog } from "../../infrastructure/persistence/artifacts/sqlite-workout.catalog";
import { SqliteArtifactRepository } from "../../infrastructure/persistence/artifacts/repositories/sqlite-artifact.repository";
import { SqliteTaskRepository } from "../../infrastructure/persistence/tasks/repositories/sqlite-task.repository";
import { SqliteJobStore } from "../../infrastructure/persistence/jobs/sqlite-job.store";
import { SqliteRecurrenceRepository } from "../../infrastructure/persistence/recurrences/repositories/sqlite-recurrence.repository";
import { SqliteCandidateQuery } from "../../infrastructure/persistence/requests/sqlite-candidate.query";
import { SqliteProjectQuery } from "../../infrastructure/persistence/projects/sqlite-project.query";
import { SqliteRequestStore } from "../../infrastructure/persistence/requests/sqlite-request.store";
import { SetConversationProjectUseCase } from "../../features/set-conversation-project/set-conversation-project.usecase";
import { SetConversationSkipReviewUseCase } from "../../features/set-conversation-skip-review/set-conversation-skip-review.usecase";
import { sql } from "@repo/sqlite";
import { trackedTask } from "../../infrastructure/persistence/testing/fixtures";
import { createSqliteTestContext, type SqliteTestContext } from "../../infrastructure/persistence/testing/sqlite-test-context";
import { FastStageError } from "../agent/errors/agent.errors";
import { GenerateFoodUseCase } from "../artifacts/generate-food.usecase";
import { ArtifactBuilder } from "../artifacts/services/artifact-builder.service";
import { CreateTaskUseCase } from "../tasks/create-task.usecase";
import type { ParsedTaskCommand } from "../tasks/gateways/task-command-parsing.gateway";
import { ChatTitleWorker } from "./chat-title-worker";
import { ConversationActionsFromUseCases } from "./conversation-actions";
import { HermesTurnWorker } from "./hermes-turn-worker";
import { ModelTurnWorker } from "./model-turn-worker";
import { RequestAgentRunner } from "./request-agent-runner";
import { uiConfig } from "./request-config";
import type { DispatchRoute } from "./request-steps";
import { RequestDispatcher } from "./request-dispatcher";
import { RequestEditTargetWorker } from "./request-edit-target-worker";
import { RequestEditWorker } from "./request-edit-worker";
import { RequestEntityWorker } from "./request-entity-worker";
import { RequestFinalizer } from "./request-finalizer";
import { RequestOperations } from "./request-operations";
import { RequestQueryWorker } from "./request-query-worker";
import { RequestTargetEditWorker } from "./request-target-edit-worker";
import {
  dispatchAnswers, entityAnswer, FakeAgentFiles, ScriptedFoodParsing, scriptedJev, PiScriptedStructuredGateway,
} from "./testing/request-test-kit";
import { VoiceTaskWorker } from "./voice-task-worker";

/**
 * O pedido de ponta a ponta no SQLite de verdade: a rota grava o pedido e o job, a fila unica entrega os jobs
 * aos handlers e o que sobra e lido como o cliente le. So os modelos (JEV, agentes, Hermes) sao combinados.
 */

let ctx: SqliteTestContext;

/** As colunas JSON voltam como texto: os testes as leem ja decodificadas. */
const JSON_COLUMNS = new Set(["data", "payload", "response"]);
/** SQL de conferencia com `$1`, `$2`..., pelo escritor (enxerga o que acabou de ser gravado). */
async function query<T extends Record<string, unknown> = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<{ rows: T[] }> {
  const { rows } = await ctx.db.execute<Record<string, unknown>>(sql.unsafe(text, params));
  return {
    rows: rows.map((row) => Object.fromEntries(
      Object.entries(row).map(([key, value]) => [key, JSON_COLUMNS.has(key) && typeof value === "string" ? JSON.parse(value) : value]),
    )) as T[],
  };
}
let jobs: JobsService;
let operations: RequestOperations;
let store: SqliteRequestStore;
let tasks: SqliteTaskRepository;
let artifacts: SqliteArtifactRepository;
/** A pergunta a que o JEV de entrada responde `yes` no proximo pedido; sem nenhuma, o pedido e uma tarefa de agente. */
let route: DispatchRoute | undefined = "write";
/** O modelo que atende um pedido de configuracao; sem ele, o modo modelo nao vale para o usuario. */
let configModel: ModelSelection | undefined;
let hermesReply: (input: HermesChatInput) => Promise<{ text: string; trace: AgentTraceDto }>;
let modelReply: (input: ClaudeCodeTurnInput) => Promise<{ text: string; trace: AgentTraceDto }>;
let command: ParsedTaskCommand;
const gateway = new PiScriptedStructuredGateway();
const foodParsing = new ScriptedFoodParsing();
const actor = { userId: "user-1" };
/** As chamadas ao modelo dos agentes do pedido: o titulo da conversa e outra chamada, depois do primeiro turno. */
const agentCalls = () => gateway.calls.filter((call) => call.schemaName !== "chat_title");

// Hoje: os candidatos de edicao sao as tarefas de ontem, hoje e amanha.
const TODAY = new Date().toISOString().slice(0, 10);
const iso = (hour: number) => `${TODAY}T${String(hour).padStart(2, "0")}:00:00-03:00`;
const task = (name: string, kind: string, hour: number, over: Record<string, unknown> = {}) => ({
  name, kind, status: null, priority: null, longRunning: false, startedAt: iso(hour), estimatedFinishAt: null,
  description: null, tags: [], subtaskOf: null, foods: null, foodName: null, ...over,
});
const noTask = {
  name: null, kind: null, status: null, priority: null, startedAt: null, estimatedFinishAt: null, finishedAt: null,
  description: null, tags: null,
};

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  const database = ctx.database;
  const env = getJobsEnv({ AI_JOBS_LEASE_MS: "60000", AI_JOBS_MAX_ATTEMPTS: "1", AI_JOBS_CONCURRENCY: "4" });
  jobs = new JobsService(new SqliteJobStore(database, env.AI_JOBS_LEASE_MS, env.AI_JOBS_MAX_ATTEMPTS), env);
  tasks = new SqliteTaskRepository(ctx.db);
  artifacts = new SqliteArtifactRepository(ctx.db);
  const repositories = { tasks, artifacts, recurrences: new SqliteRecurrenceRepository(ctx.db) };
  const artifactBuilder = new ArtifactBuilder(new SqliteWorkoutCatalog(ctx.db));
  const batchWriter = new SqliteEntityBatchWriter(ctx.db);
  const createTask = new CreateTaskUseCase(tasks, artifacts, artifactBuilder, batchWriter);
  store = new SqliteRequestStore(database);
  const sql = new SqliteScopedSqlQuery(ctx.db);
  const projectQuery = new SqliteProjectQuery(ctx.db);
  const runner = new RequestAgentRunner(gateway, { thoughts: store, reasoning: "low" });

  // O JEV so responde as perguntas do destino; o resto e do agente de escrita.
  const jev = scriptedJev(() => dispatchAnswers(route));

  const deps = { store, runner, batchWriter, repositories, createTask };
  operations = new RequestOperations(jobs, store, {
    dispatcher: new RequestDispatcher(store, jev.client, {
      candidates: new SqliteCandidateQuery(database), model: async () => configModel,
      // A conversa age sobre si mesma pelos casos de uso, sem o Hermes (o `hermes` daqui nem foi combinado nestes casos).
      conversation: new ConversationActionsFromUseCases(
        new SetConversationProjectUseCase(store, projectQuery), new SetConversationSkipReviewUseCase(store), projectQuery,
      ),
    }),
    entity: new RequestEntityWorker({ ...deps, sql, projects: new SqliteProjectQuery(ctx.db) }),
    edit: new RequestEditWorker(deps),
    query: new RequestQueryWorker({ store, runner, sql, projects: new SqliteProjectQuery(ctx.db) }),
    finalizer: new RequestFinalizer({ store, runner }),
    editTarget: new RequestEditTargetWorker({
      store, repositories, files: new FakeAgentFiles(), failureText: (code) => uiConfig.targetFailed[code],
    }),
    targetEdit: new RequestTargetEditWorker({ ...deps, foodParsing, artifactBuilder, files: new FakeAgentFiles() }),
    hermes: new HermesTurnWorker(store, { chat: (input) => hermesReply(input) }),
    model: new ModelTurnWorker(store, { claudeCode: { owner: "user-1", chat: (input) => modelReply(input) } }),
    voice: new VoiceTaskWorker({
      store, parsing: { parseCommand: async () => command }, createTask, batchWriter,
    }),
    title: new ChatTitleWorker({ store, runner }),
    food: new GenerateFoodUseCase(artifacts, foodParsing),
  });
  operations.startHandlers();
  // Cada mudanca de status de uma tarefa de agente fica registrada, na ordem: e o que prova o ciclo de vida inteiro,
  // inclusive os status que duram um instante (`starting`).
  ctx.database.handle.exec(`
    CREATE TABLE status_log (n INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL, status TEXT NOT NULL, finished INTEGER NOT NULL);
    CREATE TRIGGER tasks_log_insert AFTER INSERT ON tasks WHEN NEW.actor = 'agent'
    BEGIN
      INSERT INTO status_log (task_id, status, finished) VALUES (NEW.id, NEW.status, NEW.finished_at IS NOT NULL);
    END;
    CREATE TRIGGER tasks_log_update AFTER UPDATE ON tasks WHEN NEW.actor = 'agent' AND NEW.status IS NOT OLD.status
    BEGIN
      INSERT INTO status_log (task_id, status, finished) VALUES (NEW.id, NEW.status, NEW.finished_at IS NOT NULL);
    END;`);
}, 120000);

beforeEach(async () => {
  await ctx.reset();
  await query("DELETE FROM status_log");
  gateway.outputs.clear();
  // O titulo que o agente da a toda conversa; os testes do titulo trocam ou tiram.
  gateway.outputs.set("chat_title", { title: "Título do agente" });
  gateway.reasonings.clear();
  gateway.calls.length = 0;
  gateway.failure = undefined;
  route = "write";
  configModel = undefined;
  foodParsing.texts.length = 0;
  foodParsing.response = {
    items: [{ food: "Arroz", portion: "300 g", approximateWeightGrams: 300, caloriesKcal: 390, macronutrients: { carbohydratesGrams: 84, proteinsGrams: 8, totalFatGrams: 1, fiberGrams: 1 } }],
    recipe: { source: "model", ingredients: [{ name: "arroz", quantity: "300 g" }], steps: ["Cozinhe."] },
    modelProvider: "stub", modelName: "stub",
  };
  command = { input: { name: "Estudar", kind: "common", tags: [] }, schedule: {}, modelProvider: "stub", modelName: "stub" };
  hermesReply = async () => { throw new HermesRequestError("sem resposta combinada"); };
  modelReply = async () => { throw new ModelRequestError("sem resposta combinada"); };
});

afterAll(async () => {
  await ctx?.stop();
});

/** A fila unica entregando os jobs, como o worker faria, ate nao sobrar nenhum pronto. Devolve os tipos, na ordem. */
async function drain(): Promise<string[]> {
  for (let round = 0; round < 50; round += 1) {
    await jobs.tick();
    await jobs.idle();
    const { rows } = await query("SELECT 1 FROM jobs WHERE status IN ('queued', 'running') AND available_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now') LIMIT 1");
    if (rows.length === 0) break;
  }
  const { rows } = await query<{ kind: string }>("SELECT kind FROM jobs ORDER BY created_at, id");
  return rows.map((row) => row.kind);
}

/** Os status por que a tarefa de agente passou, na ordem. */
const historyOf = async (taskId: string) =>
  (await query<{ status: string }>("SELECT status FROM status_log WHERE task_id = $1 ORDER BY n", [taskId]))
    .rows.map((row) => row.status);

const statusOf = async (taskId: string) =>
  (await query<{ status: string }>("SELECT status FROM tasks WHERE id = $1", [taskId])).rows[0]?.status;

const jobStatuses = async () =>
  (await query<{ kind: string; status: string }>("SELECT kind, status FROM jobs ORDER BY created_at, id")).rows;

/** A conversa que termina bem fecha revisada (ela nasce com "Pular revisao" ligada) e as outras para revisar; nenhum passo ganha situacao: so ela tem. */
async function situations(requestId: string): Promise<{ request: string | null; steps: Array<string | null> }> {
  const { rows } = await query<{ id: string; kind: string; situation: string | null }>(
    "SELECT id, kind, situation FROM tasks WHERE actor = 'agent' ORDER BY id",
  );
  return {
    request: rows.find((row) => row.id === requestId)?.situation ?? null,
    steps: rows.filter((row) => row.kind === "step").map((row) => row.situation),
  };
}

test("situacao: a conversa por passos que conclui fica revisada, e o passo, sem situacao", async () => {
  gateway.outputs.set("entity", entityAnswer({ tasks: [task("Almoço", "meal", 12)] }));
  const requestId = await operations.start({ userId: "user-1", text: "almocei" }, actor);
  expect(await situations(requestId)).toEqual({ request: null, steps: [] });
  await drain();

  expect(await operations.view(requestId, actor)).toMatchObject({ status: "completed", situation: "reviewed" });
  expect(await situations(requestId)).toEqual({ request: "reviewed", steps: [null] });
});

test("situacao: a conversa que falha fica para revisar, mesmo com Pular revisao ligada", async () => {
  gateway.outputs.set("failure_explainer", { message: "Não consegui registrar o almoço." });
  const requestId = await operations.start({ userId: "user-1", text: "almocei arroz" }, actor);
  await drain();

  expect(await operations.view(requestId, actor)).toMatchObject({ status: "failed", situation: "to_review", skipReview: true });
  expect(await situations(requestId)).toEqual({ request: "to_review", steps: [null] });
});

test("situacao: a conversa cancelada enquanto rodava fica interrompida e para revisar, e os passos, sem situacao", async () => {
  gateway.outputs.set("entity", entityAnswer({ tasks: [task("Almoço", "meal", 12)] }));
  const requestId = await operations.start({ userId: "user-1", text: "almocei" }, actor);
  await jobs.tick();
  await jobs.idle();

  expect(await operations.cancel(requestId, actor)).toMatchObject({ status: "interrupted", situation: "to_review" });
  expect(await situations(requestId)).toEqual({ request: "to_review", steps: [null] });
});

test("situacao: a conversa do Hermes que conclui fica revisada", async () => {
  const trace: AgentTraceDto = { route: "hermes", status: "done", fields: [], entries: [] };
  hermesReply = async () => ({ text: "Pronto.", trace });
  const hermesId = await operations.start({ userId: "user-1", text: "fallback: oi" }, actor);
  await drain();

  expect(await operations.view(hermesId, actor)).toMatchObject({ status: "completed", situation: "reviewed" });
  expect(await situations(hermesId)).toEqual({ request: "reviewed", steps: [] });
});

test("o exemplo-guia: um passo so grava tudo, a refeicao nasce com o alimento ligado e os nutrientes sao calculados depois", async () => {
  gateway.outputs.set("entity", entityAnswer({ tasks: [
    task("Refeição", "meal", 12, { foods: "300g de arroz", foodName: "Arroz" }), task("Nadar na praia", "training", 13),
  ] }));

  const requestId = await operations.start({ userId: "user-1", text: "comendo 300g de arroz, depois vou nadar", context: { screen: "agenda" } }, actor);
  expect(await operations.view(requestId, actor)).toMatchObject({ status: "preparing", steps: [], route: "steps" });

  const ran = await drain();
  expect(ran.filter((kind) => kind.startsWith("request-")).sort()).toEqual([
    "request-dispatch", "request-finalize", "request-step",
  ]);
  expect(ran).toContain("food-generation");
  expect((await jobStatuses()).every((job) => job.status === "succeeded")).toBe(true);

  const view = await operations.view(requestId, actor);
  expect(view).toMatchObject({ status: "completed", title: "Título do agente", text: "comendo 300g de arroz, depois vou nadar" });
  expect(view.message).toBeUndefined();
  expect(view.steps.map((step) => [step.agent, step.label, step.status])).toEqual([
    ["entity", "Criando e atualizando registros", "completed"],
  ]);
  // A refeicao leva o nome que o agente deu ao que foi comido, o mesmo do alimento.
  const meal = view.entities.find((entity) => entity.kind === "task" && entity.name === "Arroz");
  const swim = view.entities.find((entity) => entity.name === "Nadar na praia");
  const foods = view.entities.filter((entity) => entity.kind === "artifact");
  expect(foods).toHaveLength(1);
  const food = foods[0];
  expect(food).toMatchObject({ artifactType: "food", operation: "create", linkedTo: [{ kind: "task", id: meal?.id }] });
  expect(meal).toMatchObject({ kind: "task", operation: "create", linkedTo: [{ kind: "artifact", id: food?.id }] });
  expect(swim?.linkedTo).toEqual([]);
  expect(view.trace).toMatchObject({ route: "steps", status: "done" });

  // A refeicao ja nasceu criando o alimento: nenhuma tarefa foi revisada para ligar.
  const stored = await tasks.findById(meal?.id as string);
  expect(stored?.artifactLinks).toEqual([{ artifactId: food?.id, relation: "creates", fromRecurrence: false }]);
  expect(stored?.revision).toBe(1);
  expect((await tasks.findById(swim?.id as string))?.revision).toBe(1);

  // O alimento nasceu pendente e o pedido de construcao calculou os nutrientes.
  const data = (await artifacts.findById(food?.id as string))?.data as FoodData;
  expect(data).toMatchObject({ description: "300g de arroz", generation: { status: "completed" }, totals: { totalCaloriesKcal: 390 } });
  expect(foodParsing.texts).toEqual(["300g de arroz"]);
  const list = await operations.list(actor);
  expect(list.map((request) => [request.route, request.kind, request.status]).sort()).toEqual([
    ["food", "build_request", "completed"], ["steps", "chat", "completed"],
  ]);
  const build = list.find((request) => request.route === "food");
  expect(build).toMatchObject({ text: "300g de arroz", entities: [{ kind: "artifact", id: food?.id, operation: "update" }] });
  expect(build?.trace).toBeUndefined();

  // Os pedidos e os passos nao aparecem na consulta do agente nem como tarefa de pessoa.
  const humans = await query("SELECT name FROM tasks WHERE actor = 'human' ORDER BY name");
  expect(humans.rows.map((row) => row.name)).toEqual(["Arroz", "Nadar na praia"]);
});

test("a nota que o agente liga a tarefa nova nasce ligada, no mesmo lote, sem outro modelo", async () => {
  gateway.outputs.set("entity", entityAnswer({
    tasks: [task("Reunião com a Ana", "common", 15)],
    artifacts: [{ name: "Pauta da reunião", content: "orçamento e contratação", taskIndex: 0, taskId: null }],
  }));

  const requestId = await operations.start({ userId: "user-1", text: "reunião com a Ana às 15h, pauta: orçamento e contratação" }, actor);
  await drain();

  const view = await operations.view(requestId, actor);
  expect(view.status).toBe("completed");
  const meeting = view.entities.find((entity) => entity.kind === "task");
  const agenda = view.entities.find((entity) => entity.kind === "artifact");
  expect(meeting).toMatchObject({ name: "Reunião com a Ana", linkedTo: [{ kind: "artifact", id: agenda?.id }] });
  expect(agenda).toMatchObject({ artifactType: "text", name: "Pauta da reunião", linkedTo: [{ kind: "task", id: meeting?.id }] });
  expect(await tasks.findById(meeting?.id as string)).toMatchObject({
    artifactLinks: [{ artifactId: agenda?.id, relation: "creates", fromRecurrence: false }],
  });
  // Uma chamada ao modelo, e so ela: a do agente de escrita.
  expect(agentCalls().map((call) => call.schemaName)).toEqual(["entity"]);
});

test("edicao: o agente de escrita recebe os candidatos do servidor e muda so o que o pedido cita; a continuacao e o segundo turno da conversa", async () => {
  gateway.outputs.set("entity", entityAnswer({ tasks: [task("Reunião", "common", 12)] }));
  const first = await operations.start({ userId: "user-1", text: "reunião ao meio-dia" }, actor);
  await drain();
  const [meeting] = (await operations.view(first, actor)).entities;

  gateway.outputs.set("entity", entityAnswer({ taskEdits: [{ ...noTask, id: meeting?.id, estimatedFinishAt: iso(14) }] }));
  const second = await operations.start({ userId: "user-1", text: "terminei a reunião às 14h", sessionId: first }, actor);
  await drain();

  const view = await operations.view(second, actor);
  expect(second).toBe(first);
  expect(view).toMatchObject({
    status: "completed", turnId: expect.any(String),
    steps: [{ agent: "entity", status: "completed" }],
    entities: [{ kind: "task", id: meeting?.id, name: "Reunião", operation: "update" }],
  });
  expect(view.turns).toHaveLength(2);
  expect(view.sessionId).toBeUndefined();
  expect(await tasks.findById(meeting?.id as string)).toMatchObject({ estimatedFinishAt: new Date(iso(14)), revision: 2 });
  // O agente recebeu a reuniao entre os candidatos que o servidor listou; o JEV nao escolheu nenhum.
  expect(agentCalls().at(-1)?.user).toContain(meeting?.id as string);
  const routing = view.trace?.entries.find((entry) => entry.kind === "routing");
  expect(routing?.fields).toContainEqual({ label: "Candidatos de edição", value: "1" });
  expect(routing?.fields).toContainEqual({ label: "Destino", value: "criar ou atualizar registros" });
});

test("consulta: as linhas ficam no passo e so enxergam as tarefas de pessoa do usuario", async () => {
  gateway.outputs.set("entity", entityAnswer({ tasks: [task("Reunião", "common", 12)] }));
  await operations.start({ userId: "user-1", text: "reunião ao meio-dia" }, actor);
  await drain();

  route = "query";
  gateway.outputs.set("query", { sql: "SELECT name FROM tasks ORDER BY name" });
  const requestId = await operations.start({ userId: "user-1", text: "o que tenho hoje?" }, actor);
  await drain();

  const view = await operations.view(requestId, actor);
  expect(view.status).toBe("completed");
  expect(view.steps).toMatchObject([{ agent: "query", status: "completed", result: { columns: ["name"], rows: [["Reunião"]], truncated: false } }]);
  expect(agentCalls().at(-1)?.user).toContain("Esquema:");
});

test("o Claude Code recebe a escolha e retoma a sessao dele no turno seguinte, e a resposta fica no pedido", async () => {
  const trace: AgentTraceDto = { route: "model", status: "done", fields: [], entries: [] };
  const model = { provider: "claude_code", model: "default", effort: "low" } as const;
  const selections: ClaudeCodeTurnInput["selection"][] = [];
  const resumes: Array<string | undefined> = [];
  modelReply = async (input) => {
    selections.push(input.selection);
    resumes.push(input.resume);
    await input.onSession?.("sess-1");
    return { text: `Modelo: ${input.text}`, trace };
  };

  const first = await operations.startModel({ userId: "user-1", text: "oi", clientMessageId: "model-1", model }, actor);
  await drain();
  const second = await operations.startModel({ userId: "user-1", text: "e agora?", sessionId: first.id, clientMessageId: "model-2", model }, actor);
  await drain();

  expect(resumes).toEqual([undefined, "sess-1"]);
  expect(selections).toEqual([model, model]);
  // A segunda mensagem e um turno da conversa: o id e o mesmo.
  expect(second.id).toBe(first.id);
  expect(await operations.view(second.id, actor)).toMatchObject({
    kind: "chat", route: "model", status: "completed", message: "Modelo: e agora?", trace: { route: "model" }, model,
  });
});

test("configuracao do app vai ao modo modelo, com o modelo padrao do ambiente; sem o modo, vai ao Hermes", async () => {
  const trace: AgentTraceDto = { route: "model", status: "done", fields: [], entries: [] };
  const selections: ClaudeCodeTurnInput["selection"][] = [];
  modelReply = async (input) => {
    selections.push(input.selection);
    return { text: `Modelo: ${input.text}`, trace };
  };
  hermesReply = async (input) => ({ text: `Hermes: ${input.text}`, trace: { ...trace, route: "hermes" } });

  route = "config";
  configModel = { provider: "claude_code", model: "default", effort: "medium" };
  const first = await operations.start({ userId: "user-1", text: "qual modelo você está usando?" }, actor);
  await drain();

  // O pedido nasceu na rota do chat e o despacho o passou a rota do modelo, com a escolha gravada nele.
  const view = await operations.view(first, actor);
  expect(view).toMatchObject({
    route: "model", status: "completed", message: "Modelo: qual modelo você está usando?", steps: [], model: configModel,
  });
  expect(selections).toEqual([configModel]);
  expect(agentCalls()).toEqual([]);

  // Sem o modo modelo para este usuario, quem atende e o Hermes.
  configModel = undefined;
  const second = await operations.start({ userId: "user-1", text: "troca para o Claude" }, actor);
  await drain();
  expect(await operations.view(second, actor)).toMatchObject({ route: "hermes", status: "completed", message: "Hermes: troca para o Claude" });
});

test("tarefa de agente e `fallback:` vao ao Hermes, na sessao da conversa", async () => {
  const trace: AgentTraceDto = { route: "hermes", status: "done", fields: [], entries: [] };
  const seen: Array<{ text: string; sessionId: string }> = [];
  hermesReply = async (input) => {
    seen.push({ text: input.text, sessionId: input.sessionId });
    return { text: `Hermes: ${input.text}`, trace };
  };

  // O JEV responde nao as tres perguntas: e uma tarefa de agente, e o pedido muda para a rota do Hermes, sem passo.
  route = undefined;
  const first = await operations.start({ userId: "user-1", text: "me conta uma piada" }, actor);
  await drain();
  const view = await operations.view(first, actor);
  expect(view).toMatchObject({ route: "hermes", status: "completed", message: "Hermes: me conta uma piada", steps: [] });
  expect(agentCalls()).toEqual([]);

  // `fallback:` pula o JEV e vai direto, sem o prefixo, na mesma sessao do Hermes.
  const second = await operations.start({ userId: "user-1", text: "fallback: e outra", sessionId: first }, actor);
  await drain();
  expect(await operations.view(second, actor)).toMatchObject({ route: "hermes", status: "completed", message: "Hermes: e outra" });
  expect(seen).toEqual([
    { text: "me conta uma piada", sessionId: `braid-user-1-${first}` },
    { text: "e outra", sessionId: `braid-user-1-${first}` },
  ]);
});

test("o passo de escrita que falha fecha o pedido com a explicacao, sem gravar nada", async () => {
  // Sem saida combinada para o agente de escrita, o provedor roteirizado responde com erro e o passo dele falha.
  gateway.outputs.set("failure_explainer", { message: "Não consegui registrar o almoço." });

  const requestId = await operations.start({ userId: "user-1", text: "almocei arroz" }, actor);
  await drain();

  const view = await operations.view(requestId, actor);
  expect(view).toMatchObject({ status: "failed", message: "Não consegui registrar o almoço.", entities: [] });
  expect(view.steps.map((step) => [step.agent, step.status, step.errorCode])).toEqual([["entity", "failed", "agent_provider"]]);
  expect((await query("SELECT 1 FROM tasks WHERE actor = 'human'")).rows).toHaveLength(0);
});

test("o job de um passo que morre nunca deixa o pedido aberto", async () => {
  const requestId = await operations.start({ userId: "user-1", text: "almocei" }, actor);
  await jobs.tick();
  await jobs.idle();
  // O worker morreu no meio: sem tentativa sobrando, a fila projeta a falha no passo.
  await query("UPDATE jobs SET attempts = 5 WHERE kind = 'request-step'");
  await drain();

  const view = await operations.view(requestId, actor);
  expect(view.steps).toMatchObject([{ agent: "entity", status: "failed", errorCode: "unavailable" }]);
  expect(view).toMatchObject({ status: "failed", message: "Não consegui concluir: criando e atualizando registros." });
  expect((await jobStatuses()).find((job) => job.kind === "request-step")?.status).toBe("failed");
});

test("edicao pela tela de detalhe: o alvo escolhe o agente, sem JEV; alvo que nao existe falha com o texto predefinido", async () => {
  const sleep = Artifact.create({ userId: "user-1", type: "sleep", name: "Sono", data: { trackedSleepTime: 400, score: 70 } });
  await artifacts.save(sleep);
  gateway.outputs.set("sleep_edit", { edits: [{ id: sleep.id, name: null, trackedSleepTime: 480, score: null, tags: null }] });

  const requestId = await operations.startEdit({ userId: "user-1", text: "dormi 8h", entityType: "sleep_artifact", entityId: sleep.id }, actor);
  expect(await drain()).toEqual(["request-edit-target", "request-step", "request-finalize"]);

  const view = await operations.view(requestId, actor);
  expect(view).toMatchObject({
    status: "completed", steps: [{ agent: "sleep-edit", label: "Editando o sono", status: "completed" }],
    entities: [{ kind: "artifact", id: sleep.id, artifactType: "sleep", operation: "update", linkedTo: [] }],
  });
  expect(view.trace?.entries.map((entry) => entry.kind)).toEqual(["request", "agent", "answer"]);
  expect(await artifacts.findById(sleep.id)).toMatchObject({ data: { trackedSleepTime: 480, score: 70 }, revision: 2 });

  const missing = await operations.startEdit({ userId: "user-1", text: "mude", entityType: "task", entityId: "nao-existe" }, actor);
  await drain();
  expect(await operations.view(missing, actor)).toMatchObject({
    status: "failed", errorCode: "invalid_input", message: uiConfig.targetFailed.not_found, steps: [],
  });
});

test("voz: o pedido gera a tarefa de pessoa; reenviar a mesma fala nao cria outro", async () => {
  const requestId = await operations.startVoice({ transcript: "comecei a estudar", clientMessageId: "v1" }, actor);
  expect(await operations.startVoice({ transcript: "comecei a estudar", clientMessageId: "v1" }, actor)).toBe(requestId);
  expect(await drain()).toEqual(["voice-task"]);

  const view = await operations.view(requestId, actor);
  expect(view).toMatchObject({
    route: "voice", status: "completed", text: "comecei a estudar", steps: [],
    entities: [{ kind: "task", name: "Estudar", operation: "create" }],
  });
  expect(view.trace).toBeUndefined();
  const created = await tasks.findById(view.entities[0]?.id as string);
  expect(created).toMatchObject({ actor: "human", description: "comecei a estudar" });
  expect((await query("SELECT 1 FROM tasks WHERE actor = 'human'")).rows).toHaveLength(1);
});

test("voz: o modelo falha de vez e o pedido termina como falha, sem tarefa", async () => {
  command = undefined as never;
  const requestId = await operations.startVoice({ transcript: "comecei a estudar" }, actor);
  await drain();
  expect(await operations.view(requestId, actor)).toMatchObject({ status: "failed", errorCode: "unavailable", message: uiConfig.requestFailed, entities: [] });
});

test("Hermes: o rastro vem do progresso enquanto roda e das entradas depois que o job termina", async () => {
  const live: AgentTraceDto = {
    route: "hermes", status: "running", fields: [],
    entries: [{ id: "t1", kind: "tool", label: "Listou a agenda", source: "mcp_braid_list_agenda_tasks", status: "running" }],
  };
  const final: AgentTraceDto = { ...live, status: "done", durationMs: 900, entries: [{ ...live.entries[0], status: "done" } as AgentTraceDto["entries"][number]] };
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let session = "";
  hermesReply = async (input) => {
    session = input.sessionId;
    input.onTrace?.(live);
    await gate;
    return { text: "Você tem uma reunião.", trace: final };
  };

  const accepted = await operations.startHermes({ userId: "user-1", text: "o que tenho hoje?", clientMessageId: "m1" }, actor);
  expect(accepted).toMatchObject({ route: "hermes", status: "queued" });
  expect((await operations.startHermes({ userId: "user-1", text: "o que tenho hoje?", clientMessageId: "m1" }, actor)).id).toBe(accepted.id);

  await jobs.tick();
  await expect.poll(async () => (await operations.view(accepted.id, actor)).progress).toBe("Listou a agenda");
  expect(await operations.view(accepted.id, actor)).toMatchObject({
    status: "running", trace: live, steps: [{ id: "t1", agent: "mcp_braid_list_agenda_tasks", status: "running" }],
  });
  release();
  await jobs.idle();

  expect(session).toBe(`braid-user-1-${accepted.id}`);
  // O job terminou e um dia sera apagado: o que o cliente le sai do pedido.
  await query("DELETE FROM jobs");
  const view = await operations.view(accepted.id, actor);
  expect(view).toMatchObject({
    status: "completed", message: "Você tem uma reunião.", trace: final,
    steps: [{ id: "t1", label: "Listou a agenda", status: "completed" }],
  });
  expect(view.progress).toBeUndefined();
});

test("cancelar: os jobs vivos param, o pedido que rodava fica interrompido, o passo que nao comecou fica cancelado e nada mais e gravado", async () => {
  gateway.outputs.set("entity", entityAnswer({ tasks: [task("Almoço", "meal", 12)] }));
  const requestId = await operations.start({ userId: "user-1", text: "almocei" }, actor);
  await jobs.tick();
  await jobs.idle();

  // O despacho ja desdobrou o pedido em passos: ele esta `running`, e cancelar o que roda deixa `interrupted`.
  const cancelled = await operations.cancel(requestId, actor);
  expect(cancelled).toMatchObject({ status: "interrupted", errorCode: "cancelled" });
  expect(cancelled.steps.map((step) => step.status)).toEqual(["cancelled"]);
  await drain();

  expect((await jobStatuses()).filter((job) => job.kind === "request-step").map((job) => job.status)).toEqual(["cancelled"]);
  expect((await query("SELECT 1 FROM tasks WHERE actor = 'human'")).rows).toHaveLength(0);
  expect(agentCalls()).toHaveLength(0);
  expect(await operations.view(requestId, actor)).toMatchObject({ status: "interrupted", entities: [] });
});

test("o modelo fora do ar vira passo vermelho com codigo, e o texto do usuario so aparece em mensagens, pensamentos e insumos", async () => {
  gateway.failure = new FastStageError("timeout");
  const text = "almocei com a Dona Zuleide";
  const requestId = await operations.start({ userId: "user-1", text }, actor);
  await drain();

  expect((await operations.view(requestId, actor)).steps).toMatchObject([{ status: "failed", errorCode: "agent_timeout" }]);
  const leaked = await query(
    "SELECT kind FROM task_entries WHERE kind IN ('trace', 'result') AND (content LIKE '%Zuleide%' OR data LIKE '%Zuleide%')");
  expect(leaked.rows).toEqual([]);
  const traces = await query("SELECT content FROM task_entries WHERE kind = 'trace'");
  expect(traces.rows.length).toBeGreaterThan(0);
  expect(traces.rows.every((row) => row.content === null)).toBe(true);
});

// Projetos (ADR 0022): o trabalho de um pedido fica no projeto dele.

const projectOf = async (taskId: string) => {
  const [row] = (await query<{ name: string; personal: number }>(
    "SELECT p.name, p.personal FROM tasks t JOIN projects p ON p.id = t.project_id WHERE t.id = $1", [taskId],
  )).rows;
  return row ? { name: row.name, personal: row.personal === 1 } : undefined;
};

async function newProject(name: string, userId = "user-1"): Promise<string> {
  const id = ulid();
  await query("INSERT INTO projects (id, user_id, name, glyph) VALUES ($1, $2, $3, 'knot')", [id, userId, name]);
  return id;
}

const stepIdsOf = async (requestId: string) =>
  (await query<{ id: string }>(
    "SELECT to_task_id AS id FROM task_task_relation WHERE from_task_id = $1 AND relation = 'step'", [requestId],
  )).rows.map((row) => row.id);

test("projeto: o pedido com projectId nasce nele, e os passos e a tarefa que ele cria pela rota por passos ficam la", async () => {
  const braid = await newProject("braid");
  gateway.outputs.set("entity", entityAnswer({ tasks: [task("Revisar o PR", "common", 10)] }));

  const requestId = await operations.start({ userId: "user-1", text: "revisar o PR do braid", projectId: braid }, actor);
  await drain();

  const view = await operations.view(requestId, actor);
  expect(view.project).toMatchObject({ id: braid, name: "braid", personal: false });
  const steps = await stepIdsOf(requestId);
  expect(steps).toHaveLength(1);
  expect(await projectOf(steps[0] as string)).toEqual({ name: "braid", personal: false });
  const created = view.entities.find((entity) => entity.kind === "task");
  expect(await projectOf(created?.id as string)).toEqual({ name: "braid", personal: false });
});

test("projeto: sem projectId, o pedido, os passos e a tarefa criada ficam em personal", async () => {
  await newProject("braid");
  gateway.outputs.set("entity", entityAnswer({ tasks: [task("Ler", "common", 10)] }));

  const requestId = await operations.start({ userId: "user-1", text: "ler um livro" }, actor);
  await drain();

  const view = await operations.view(requestId, actor);
  expect(view.project).toMatchObject({ name: "diario", personal: true });
  for (const id of [...(await stepIdsOf(requestId)), view.entities[0]?.id as string]) {
    expect(await projectOf(id)).toEqual({ name: "diario", personal: true });
  }
});

test("projeto: o pedido que continua uma sessao fica no projeto do primeiro pedido dela", async () => {
  const braid = await newProject("braid");
  gateway.outputs.set("entity", entityAnswer({ tasks: [task("Reunião", "common", 12)] }));
  const first = await operations.start({ userId: "user-1", text: "reunião ao meio-dia", projectId: braid }, actor);
  await drain();

  gateway.outputs.set("entity", entityAnswer({ tasks: [task("Retro", "common", 15)] }));
  const second = await operations.start({ userId: "user-1", text: "e uma retro às 15h", sessionId: first }, actor);
  await drain();

  const view = await operations.view(second, actor);
  expect(view.project).toMatchObject({ id: braid, name: "braid" });
  expect(await projectOf((await stepIdsOf(second))[0] as string)).toEqual({ name: "braid", personal: false });
  expect(await projectOf(view.entities[0]?.id as string)).toEqual({ name: "braid", personal: false });
});

test("projeto: a continuacao no Hermes e no modo modelo tambem fica no projeto do primeiro pedido", async () => {
  const braid = await newProject("braid");
  const trace: AgentTraceDto = { route: "hermes", status: "done", fields: [], entries: [] };
  hermesReply = async () => ({ text: "ok", trace });
  modelReply = async () => ({ text: "ok", trace });
  const model = { provider: "claude_code", model: "default", effort: "low" } as const;

  const first = await operations.startHermes({ userId: "user-1", text: "oi", clientMessageId: "h1", projectId: braid }, actor);
  await drain();
  const hermes = await operations.startHermes({ userId: "user-1", text: "e agora?", sessionId: first.id, clientMessageId: "h2" }, actor);
  const modelTurn = await operations.startModel({ userId: "user-1", text: "e agora?", sessionId: first.id, clientMessageId: "m2", model }, actor);
  await drain();

  expect(first.project.id).toBe(braid);
  expect(hermes.project.id).toBe(braid);
  expect(modelTurn.project.id).toBe(braid);
});

test("projeto: o pedido de edicao sobre uma tarefa fica no projeto dela, e a subtarefa que ele cria tambem", async () => {
  const braid = await newProject("braid");
  const parent = trackedTask("user-1", "Lançar a versão");
  await tasks.save(parent);
  await query("UPDATE tasks SET project_id = $1 WHERE id = $2", [braid, parent.id]);
  gateway.outputs.set("task_edit", entityEdit(parent.id, ["Escrever as notas"]));

  const requestId = await operations.startEdit({ userId: "user-1", text: "divida em partes", entityType: "task", entityId: parent.id }, actor);
  await drain();

  const view = await operations.view(requestId, actor);
  expect(view.project).toMatchObject({ id: braid, name: "braid" });
  expect(await projectOf((await stepIdsOf(requestId))[0] as string)).toEqual({ name: "braid", personal: false });
  const subtask = view.entities.find((entity) => entity.operation === "create");
  expect(subtask).toBeDefined();
  expect(await projectOf(subtask?.id as string)).toEqual({ name: "braid", personal: false });
  // A tarefa editada continua onde estava.
  expect(await projectOf(parent.id)).toEqual({ name: "braid", personal: false });
});

test("projeto: o projectId das tres rotas vale sobre a sessao, e o projeto de outro usuario e recusado", async () => {
  const braid = await newProject("braid");
  const other = await newProject("outro");
  const alheio = await newProject("dele", "user-2");
  const trace: AgentTraceDto = { route: "hermes", status: "done", fields: [], entries: [] };
  hermesReply = async () => ({ text: "ok", trace });
  modelReply = async () => ({ text: "ok", trace });
  const model = { provider: "claude_code", model: "default", effort: "low" } as const;
  const first = await operations.start({ userId: "user-1", text: "primeiro", projectId: braid }, actor);

  const chat = await operations.start({ userId: "user-1", text: "segundo", sessionId: first, projectId: other }, actor);
  const hermes = await operations.startHermes({ userId: "user-1", text: "oi", clientMessageId: "h1", sessionId: first, projectId: other }, actor);
  const modelTurn = await operations.startModel({ userId: "user-1", text: "oi", clientMessageId: "m1", sessionId: first, projectId: other, model }, actor);

  // A conversa fica no projeto dela: mudar de projeto no meio e um pedido a parte (ticket 130).
  expect(chat).toBe(first);
  expect((await operations.view(chat, actor)).project.id).toBe(braid);
  expect(hermes.project.id).toBe(other);
  expect(modelTurn.project.id).toBe(other);

  const before = (await query("SELECT 1 FROM tasks")).rows.length;
  await expect(operations.start({ userId: "user-1", text: "x", projectId: alheio }, actor)).rejects.toBeInstanceOf(ProjectNotFoundError);
  await expect(operations.startHermes({ userId: "user-1", text: "x", clientMessageId: "h9", projectId: alheio }, actor)).rejects.toBeInstanceOf(ProjectNotFoundError);
  await expect(operations.startModel({ userId: "user-1", text: "x", clientMessageId: "m9", projectId: alheio, model }, actor)).rejects.toBeInstanceOf(ProjectNotFoundError);
  expect((await query("SELECT 1 FROM tasks")).rows).toHaveLength(before);
});

test("projeto: o pedido de voz e o calculo de alimento ficam em personal, mesmo com outros projetos", async () => {
  await newProject("braid");
  const spoken = await operations.startVoice({ transcript: "comecei a estudar" }, actor);
  gateway.outputs.set("entity", entityAnswer({ tasks: [task("Refeição", "meal", 12, { foods: "300g de arroz", foodName: "Arroz" })] }));
  const written = await operations.start({ userId: "user-1", text: "comendo 300g de arroz", projectId: await newProject("dieta") }, actor);
  await drain();

  const voice = await operations.view(spoken, actor);
  expect(voice.project).toMatchObject({ name: "diario", personal: true });
  expect(await projectOf(voice.entities[0]?.id as string)).toEqual({ name: "diario", personal: true });
  const build = (await operations.list(actor)).find((request) => request.route === "food");
  expect(build?.project).toMatchObject({ name: "diario", personal: true });
  expect((await operations.view(written, actor)).project.name).toBe("dieta");
});

/** A saida do agente de edicao: so cria subtarefas sob a tarefa. */
function entityEdit(id: string, subtasks: string[]) {
  return {
    query: null,
    edits: [{
      id, name: null, kind: null, status: null, priority: null, startedAt: null, estimatedFinishAt: null, finishedAt: null,
      description: null, location: null, tags: null,
      subtasks: subtasks.map((name) => ({ name, status: null, priority: null, startedAt: null, estimatedFinishAt: null, description: null })),
    }],
  };
}

// O ciclo de vida do pedido (spec 51, ticket 56): preparing, queued, starting, running e como ele termina.

test("ciclo de vida: o pedido do chat nasce preparing e chega a completed passando por running; o passo vai de queued a completed", async () => {
  gateway.outputs.set("entity", entityAnswer({ tasks: [task("Almoço", "meal", 12)] }));
  const requestId = await operations.start({ userId: "user-1", text: "almocei" }, actor);
  expect(await historyOf(requestId)).toEqual(["preparing"]);
  await drain();

  expect(await historyOf(requestId)).toEqual(["preparing", "running", "completed"]);
  const [stepId] = await stepIdsOf(requestId);
  expect(await historyOf(stepId as string)).toEqual(["queued", "running", "completed"]);
});

test("ciclo de vida: a edicao por alvo tambem nasce preparing e segue para running", async () => {
  const sleep = Artifact.create({ userId: "user-1", type: "sleep", name: "Sono", data: { trackedSleepTime: 400, score: 70 } });
  await artifacts.save(sleep);
  gateway.outputs.set("sleep_edit", { edits: [{ id: sleep.id, name: null, trackedSleepTime: 480, score: null, tags: null }] });
  const requestId = await operations.startEdit({ userId: "user-1", text: "dormi 8h", entityType: "sleep_artifact", entityId: sleep.id }, actor);
  await drain();
  expect(await historyOf(requestId)).toEqual(["preparing", "running", "completed"]);
});

test("ciclo de vida: o pedido entregue ao Hermes ou ao modo modelo vai a queued, starting e running", async () => {
  const trace: AgentTraceDto = { route: "hermes", status: "done", fields: [], entries: [] };
  const seen: string[] = [];
  hermesReply = async (input) => {
    seen.push((await statusOf(input.sessionId.replace("braid-user-1-", ""))) ?? "");
    return { text: "ok", trace };
  };
  modelReply = async () => ({ text: "ok", trace: { ...trace, route: "model" } });

  route = undefined;
  const hermes = await operations.start({ userId: "user-1", text: "me conta uma piada" }, actor);
  await drain();
  expect(await historyOf(hermes)).toEqual(["preparing", "queued", "starting", "running", "completed"]);
  // O Hermes ja estava sendo chamado com o pedido em `running`.
  expect(seen).toEqual(["running"]);

  route = "config";
  configModel = { provider: "claude_code", model: "default", effort: "medium" };
  const model = await operations.start({ userId: "user-1", text: "qual modelo?" }, actor);
  await drain();
  expect(await historyOf(model)).toEqual(["preparing", "queued", "starting", "running", "completed"]);
});

test("ciclo de vida: o pedido que ja nasce com destino nasce queued e passa por starting e running (Hermes, modelo, voz e alimento)", async () => {
  const trace: AgentTraceDto = { route: "hermes", status: "done", fields: [], entries: [] };
  hermesReply = async () => ({ text: "ok", trace });
  modelReply = async () => ({ text: "ok", trace });
  const model = { provider: "claude_code", model: "default", effort: "low" } as const;

  const hermes = await operations.startHermes({ userId: "user-1", text: "oi", clientMessageId: "h1" }, actor);
  const modelTurn = await operations.startModel({ userId: "user-1", text: "oi", clientMessageId: "m1", model }, actor);
  const voice = await operations.startVoice({ transcript: "comecei a estudar" }, actor);
  gateway.outputs.set("entity", entityAnswer({ tasks: [task("Refeição", "meal", 12, { foods: "300g de arroz", foodName: "Arroz" })] }));
  await operations.start({ userId: "user-1", text: "comendo 300g de arroz" }, actor);
  await drain();

  const lifecycle = ["queued", "starting", "running", "completed"];
  expect(await historyOf(hermes.id)).toEqual(lifecycle);
  expect(await historyOf(modelTurn.id)).toEqual(lifecycle);
  expect(await historyOf(voice)).toEqual(lifecycle);
  const food = (await operations.list(actor)).find((request) => request.route === "food");
  expect(await historyOf(food?.id as string)).toEqual(lifecycle);
});

test.each([["preparing"], ["queued"], ["starting"], ["waiting"]])("cancelar em %s deixa cancelled, com o codigo cancelled", async (status) => {
  const accepted = await operations.startHermes({ userId: "user-1", text: "oi", clientMessageId: `c-${status}` }, actor);
  await query("UPDATE tasks SET status = $1 WHERE id = $2", [status, accepted.id]);

  const view = await operations.cancel(accepted.id, actor);
  expect(view).toMatchObject({ status: "cancelled", errorCode: "cancelled" });
  expect(await historyOf(accepted.id)).toEqual([...new Set(["queued", status, "cancelled"])]);
  expect((await query("SELECT finished_at FROM tasks WHERE id = $1", [accepted.id])).rows[0]?.finished_at).not.toBeNull();
  // O fim passa pelo mesmo fechamento: so o turno que termina bem pula a revisao, e cancelar nao e isso.
  expect(await situations(accepted.id)).toEqual({ request: "to_review", steps: [] });
});

test("cancelar em running deixa interrupted, e os passos seguem: o queued vira cancelled e o running vira interrupted", async () => {
  const requestId = await operations.start({ userId: "user-1", text: "almocei" }, actor);
  // O pedido ainda esta `preparing`: desdobrar em dois passos o deixa `running`; um dos passos ja roda.
  const [queuedStep, runningStep] = [ulid(), ulid()];
  await store.beginSteps({ id: requestId }, [
    { id: queuedStep, agent: "entity", expected: "many" }, { id: runningStep, agent: "query", expected: "one" },
  ]);
  await query("UPDATE tasks SET status = 'running' WHERE id = $1", [runningStep]);

  const view = await operations.cancel(requestId, actor);
  expect(view).toMatchObject({ status: "interrupted", errorCode: "cancelled" });
  expect(await statusOf(queuedStep)).toBe("cancelled");
  expect(await statusOf(runningStep)).toBe("interrupted");
  expect((await query("SELECT finished_at FROM tasks WHERE id IN ($1, $2)", [queuedStep, runningStep])).rows.every((row) => row.finished_at)).toBe(true);
  expect(await historyOf(requestId)).toEqual(["preparing", "running", "interrupted"]);
  // A conversa interrompida fica para revisar; os passos, cancelado e interrompido, nao tem situacao.
  expect(await situations(requestId)).toEqual({ request: "to_review", steps: [null, null] });
});

test("a execucao que o Hermes devolve como cancelada ou interrompida deixa o pedido interrompido; o erro do executor deixa failed", async () => {
  hermesReply = async () => { throw new HermesRunInterruptedError("Hermes run was cancelled"); };
  const stopped = await operations.startHermes({ userId: "user-1", text: "oi", clientMessageId: "i1" }, actor);
  await drain();
  expect(await operations.view(stopped.id, actor)).toMatchObject({ status: "interrupted" });
  expect(await historyOf(stopped.id)).toEqual(["queued", "starting", "running", "interrupted"]);
  expect(await situations(stopped.id)).toEqual({ request: "to_review", steps: [] });

  hermesReply = async () => { throw new HermesRequestError("Hermes run failed"); };
  const broken = await operations.startHermes({ userId: "user-1", text: "oi", clientMessageId: "i2" }, actor);
  await drain();
  expect(await operations.view(broken.id, actor)).toMatchObject({ status: "failed" });
  expect(await historyOf(broken.id)).toEqual(["queued", "starting", "running", "failed"]);
});

test("o job abandonado por tentativas esgotadas deixa o pedido que rodava interrompido; o que nao tinha comecado cai em failed", async () => {
  const running = await operations.startHermes({ userId: "user-1", text: "oi", clientMessageId: "a1" }, actor);
  const waiting = await operations.startHermes({ userId: "user-1", text: "oi", clientMessageId: "a2" }, actor);
  // O worker morreu com o pedido de a1 rodando, e nenhum dos dois job tem tentativa sobrando.
  await query("UPDATE tasks SET status = 'running' WHERE id = $1", [running.id]);
  await query("UPDATE jobs SET attempts = 5 WHERE kind = 'hermes-turn'");
  await drain();

  expect(await operations.view(running.id, actor)).toMatchObject({ status: "interrupted" });
  expect(await historyOf(running.id)).toEqual(["queued", "running", "interrupted"]);
  expect(await situations(running.id)).toEqual({ request: "to_review", steps: [] });
  expect(await operations.view(waiting.id, actor)).toMatchObject({ status: "failed" });
});

test("uma nova tentativa do worker sobre um pedido em starting ou running continua o trabalho", async () => {
  const trace: AgentTraceDto = { route: "hermes", status: "done", fields: [], entries: [] };
  hermesReply = async () => ({ text: "ok", trace });
  for (const status of ["starting", "running"]) {
    const accepted = await operations.startHermes({ userId: "user-1", text: "oi", clientMessageId: `r-${status}` }, actor);
    await query("UPDATE tasks SET status = $1 WHERE id = $2", [status, accepted.id]);
    await drain();
    expect(await operations.view(accepted.id, actor)).toMatchObject({ status: "completed", message: "ok" });
  }
});

test("uma transicao fora da lista e recusada e um pedido final nao reabre", async () => {
  const trace: AgentTraceDto = { route: "hermes", status: "done", fields: [], entries: [] };
  const accepted = await operations.startHermes({ userId: "user-1", text: "oi", clientMessageId: "t1" }, actor);

  // queued -> completed e queued -> interrupted nao estao na lista: o pedido continua queued.
  await store.finish(accepted.id, "completed", { message: "cedo demais", trace });
  await store.finish(accepted.id, "interrupted", {});
  expect(await statusOf(accepted.id)).toBe("queued");
  expect((await operations.view(accepted.id, actor)).message).toBeUndefined();

  await operations.cancel(accepted.id, actor);
  expect(await statusOf(accepted.id)).toBe("cancelled");
  // Cancelado e um fim: nada o reabre, nem o worker, nem o despacho, nem uma nova finalizacao.
  await store.markStarting({ id: accepted.id });
  await store.markRunning({ id: accepted.id });
  await store.beginSteps({ id: accepted.id }, [{ id: ulid(), agent: "entity", expected: "many" }]);
  await store.handToHermes({ id: accepted.id }, { answers: {}, uncertain: [] });
  await store.finish(accepted.id, "failed", {});
  expect(await historyOf(accepted.id)).toEqual(["queued", "cancelled"]);
  expect(await stepIdsOf(accepted.id)).toEqual([]);
});

// ---- A tarefa de chat (spec 135, ticket 123): a conversa e uma tarefa, cada mensagem e um turno dela. ----

const hermesTrace: AgentTraceDto = { route: "hermes", status: "done", fields: [], entries: [] };
const say = (text: string, sessionId?: string, clientMessageId = text) =>
  operations.start({ userId: "user-1", text, clientMessageId, ...(sessionId ? { sessionId } : {}) }, actor);
const chats = async () => (await query<{ id: string }>("SELECT id FROM tasks WHERE kind = 'chat'")).rows.map((row) => row.id);

/** Chama `tick` ate `done()` ser verdade: um handler que espera um portao nunca termina sozinho. */
async function until(done: () => boolean | Promise<boolean>): Promise<void> {
  await expect.poll(async () => { await jobs.tick(); return done(); }, { timeout: 5000, interval: 20 }).toBe(true);
}

test("chat: duas mensagens da mesma conversa sao dois turnos de uma tarefa so, com a mensagem, a resposta e o turnId nas entradas", async () => {
  route = undefined;
  hermesReply = async (input) => ({ text: `Hermes: ${input.text}`, trace: hermesTrace });

  const first = await say("me conta uma piada", undefined, "m1");
  await drain();
  const second = await say("e outra", first, "m2");
  expect(second).toBe(first);
  await drain();

  expect(await chats()).toEqual([first]);
  expect((await query("SELECT 1 FROM tasks WHERE kind = 'request'")).rows).toHaveLength(0);
  const view = await operations.view(first, actor);
  // A conversa espelha o ultimo turno e traz todos, em ordem.
  expect(view).toMatchObject({
    kind: "chat", status: "completed", title: "Título do agente", turnId: "m2", text: "e outra", message: "Hermes: e outra",
    turns: [
      { id: "m1", route: "hermes", status: "completed", text: "me conta uma piada", message: "Hermes: me conta uma piada" },
      { id: "m2", route: "hermes", status: "completed", text: "e outra", message: "Hermes: e outra" },
    ],
  });
  expect(view.sessionId).toBeUndefined();
  const { rows } = await query<{ kind: string; role: string | null; content: string | null; data: { turnId?: string } }>(
    "SELECT kind, role, content, data FROM task_entries WHERE task_id = $1 AND kind = 'message' ORDER BY id", [first],
  );
  expect(rows.map((row) => [row.role, row.content, row.data.turnId])).toEqual([
    ["user", "me conta uma piada", "m1"], ["agent", "Hermes: me conta uma piada", "m1"],
    ["user", "e outra", "m2"], ["agent", "Hermes: e outra", "m2"],
  ]);
  // Tudo o que o turno grava na conversa leva o turnId.
  const untagged = await query("SELECT kind FROM task_entries WHERE task_id = $1 AND data->>'turnId' IS NULL", [first]);
  expect(untagged.rows).toEqual([]);
});

test("chat: os passos da rota por passos sao tarefas step da conversa, com o turnId, e cada turno enxerga so os seus", async () => {
  gateway.outputs.set("entity", entityAnswer({ tasks: [task("Almoço", "common", 12)] }));
  const first = await say("almocei", undefined, "m1");
  await drain();
  gateway.outputs.set("entity", entityAnswer({ tasks: [task("Jantar", "common", 20)] }));
  await say("jantei", first, "m2");
  await drain();

  const steps = await query<{ id: string; data: { turnId?: string } }>("SELECT t.id, t.data FROM tasks t WHERE t.kind = 'step' ORDER BY t.id");
  expect(steps.rows.map((row) => row.data.turnId)).toEqual(["m1", "m2"]);
  const view = await operations.view(first, actor);
  expect(view.turns?.map((turn) => [turn.id, turn.steps.length, turn.entities.map((entity) => entity.name)])).toEqual([
    ["m1", 1, ["Almoço"]], ["m2", 1, ["Jantar"]],
  ]);
  expect(view).toMatchObject({ status: "completed", steps: [{ agent: "entity" }], entities: [{ name: "Jantar" }] });
  expect(view.entities).toHaveLength(1);
});

test("chat: o status da tarefa e o do ultimo turno e volta ao inicio com uma mensagem nova", async () => {
  route = undefined;
  hermesReply = async () => ({ text: "ok", trace: hermesTrace });
  const first = await say("oi", undefined, "m1");
  await drain();
  expect(await historyOf(first)).toEqual(["preparing", "queued", "starting", "running", "completed"]);
  expect(await situations(first)).toEqual({ request: "reviewed", steps: [] });

  await say("e agora?", first, "m2");
  expect(await statusOf(first)).toBe("preparing");
  expect(await situations(first)).toEqual({ request: null, steps: [] });
  expect(await operations.view(first, actor)).toMatchObject({ status: "preparing", turnId: "m2" });
  await drain();
  expect(await historyOf(first)).toEqual([
    "preparing", "queued", "starting", "running", "completed", "preparing", "queued", "starting", "running", "completed",
  ]);
  expect(await situations(first)).toEqual({ request: "reviewed", steps: [] });
});

test("chat: Pular revisao nasce ligada; desligada, o turno que termina deixa to_review e o seguinte, ligada de novo, reviewed", async () => {
  route = undefined;
  hermesReply = async () => ({ text: "ok", trace: hermesTrace });
  const chat = await say("oi", undefined, "m1");
  expect(await operations.view(chat, actor)).toMatchObject({ skipReview: true });
  await drain();
  expect(await operations.view(chat, actor)).toMatchObject({ skipReview: true, situation: "reviewed" });

  expect(await store.setReviewChoice(chat, "user-1", "to_review")).toEqual({ skipReview: false, bookmarked: false, situation: "to_review" });
  expect(await operations.view(chat, actor)).toMatchObject({ skipReview: false, situation: "to_review" });

  await say("e agora?", chat, "m2");
  await drain();
  expect(await operations.view(chat, actor)).toMatchObject({ status: "completed", skipReview: false, situation: "to_review" });

  await store.setReviewChoice(chat, "user-1", "reviewed");
  await say("mais uma", chat, "m3");
  await drain();
  expect(await operations.view(chat, actor)).toMatchObject({ skipReview: true, situation: "reviewed" });
});

/** A conversa onde a pessoa ja disse uma coisa, para o pedido seguinte agir sobre ela. */
async function conversationOnSteps(): Promise<string> {
  route = "write";
  gateway.outputs.set("entity", entityAnswer({ tasks: [task("Almoço", "common", 12)] }));
  const chat = await say("almocei", undefined, "m1");
  await drain();
  return chat;
}

test("chat: pedir no chat para pôr a conversa num projeto e feito pela rota por passos, sem Hermes e sem passo, e o turno responde o projeto", async () => {
  const casa = await newProject("Casa");
  const chat = await conversationOnSteps();
  route = "conversation_project";
  hermesReply = async () => { throw new Error("o Hermes nao deveria ser chamado"); };
  const calls = agentCalls().length;
  await say("põe esta conversa no projeto casa", chat, "m2");
  await drain();

  const view = await operations.view(chat, actor);
  expect(view).toMatchObject({
    status: "completed", project: { id: casa, name: "Casa" }, turnId: "m2",
    turns: [{ id: "m1" }, { id: "m2", status: "completed", message: "A conversa está no projeto Casa.", steps: [] }],
  });
  expect(view.message).toBe("A conversa está no projeto Casa.");
  // O mesmo turno termina como todo outro: a mensagem do agente e a marca do fim, sem passo, sem Hermes e sem agente de modelo.
  expect(agentCalls()).toHaveLength(calls);
  expect((await jobStatuses()).map((job) => job.kind)).not.toContain("hermes-turn");
  expect(await historyOf(chat)).toEqual(["preparing", "running", "completed", "preparing", "running", "completed"]);
  expect(await situations(chat)).toEqual({ request: "reviewed", steps: [null] });
  expect((await query("SELECT 1 FROM tasks WHERE kind = 'step' AND data->>'turnId' = 'm2'")).rows).toHaveLength(0);
});

test("chat: o projeto que nao existe nao muda nada, e a resposta lista os que existem", async () => {
  await newProject("Casa");
  const chat = await conversationOnSteps();
  const before = (await operations.view(chat, actor)).project;
  route = "conversation_project";
  await say("põe esta conversa no projeto Marte", chat, "m2");
  await drain();

  const view = await operations.view(chat, actor);
  expect(view.project).toEqual(before);
  expect(view).toMatchObject({ status: "completed" });
  expect(view.message).toMatch(/^Não encontrei o projeto "Marte"\. Os projetos que existem: .*Casa/);
});

test("chat: pedir no chat para mandar a conversa para revisao desliga Pular revisao e o proprio turno fecha para revisar", async () => {
  const chat = await conversationOnSteps();
  expect(await operations.view(chat, actor)).toMatchObject({ skipReview: true, situation: "reviewed" });
  route = "conversation_review";
  hermesReply = async () => { throw new Error("o Hermes nao deveria ser chamado"); };
  await say("manda esta conversa para revisão", chat, "m2");
  await drain();

  expect(await operations.view(chat, actor)).toMatchObject({
    status: "completed", skipReview: false, situation: "to_review",
    turns: [{ id: "m1" }, { id: "m2", status: "completed", message: "A conversa está para revisão: Revisada e Guardada ficaram desligadas." }],
  });
  expect((await jobStatuses()).map((job) => job.kind)).not.toContain("hermes-turn");
});

test("chat: o destino que o JEV escolheu fica na marca do fim de cada turno, inclusive o das acoes da conversa", async () => {
  const chat = await conversationOnSteps();
  route = "conversation_review";
  await say("manda esta conversa para revisão", chat, "m2");
  await drain();
  const { rows } = await query("SELECT data->'dispatch'->>'route' AS route FROM task_entries WHERE task_id = $1 AND kind = 'result' AND data->>'type' = 'turn' ORDER BY id", [chat]);
  expect(rows).toEqual([{ route: "write" }, { route: "conversation_review" }]);
});

test("chat: cada turno diz quem o respondeu, e uma conversa pode ter varios provedores e modelos", async () => {
  const chosen = { provider: "anthropic", model: "claude-haiku-5-5", effort: "high" } as const;
  route = "write";
  gateway.outputs.set("entity", entityAnswer({ tasks: [task("Almoço", "common", 12)] }));
  const chat = await operations.start({ userId: "user-1", text: "almocei", clientMessageId: "m1", model: chosen }, actor);
  await drain();
  // O JEV manda o turno seguinte ao Hermes, que diz no rastro com que modelo respondeu.
  route = undefined;
  hermesReply = async () => ({ text: "ok", trace: { ...hermesTrace, fields: [{ label: "Modelo", value: "deepseek/deepseek-v4.1-flash" }] } });
  await say("e uma piada", chat, "m2");
  await drain();
  // Um Hermes que nao diz o modelo fica so com o provedor.
  hermesReply = async () => ({ text: "ok", trace: { ...hermesTrace, fields: [] } });
  await say("outra", chat, "m3");
  await drain();
  // A acao sobre a propria conversa e feita pela API com o JEV: nenhum modelo respondeu.
  route = "conversation_review";
  await say("manda esta conversa para revisão", chat, "m4");
  await drain();

  const view = await operations.view(chat, actor);
  expect(view.turns?.map((turn) => [turn.id, turn.answeredBy])).toEqual([
    ["m1", { provider: "anthropic", model: "claude-haiku-5-5" }],
    ["m2", { provider: "openrouter", model: "deepseek/deepseek-v4.1-flash", hermes: true }],
    ["m3", { provider: "openrouter", hermes: true }],
    ["m4", undefined],
  ]);
});

test("chat: sem escolha de modelo, o turno por passos foi respondido pelos agentes do servidor, no OpenRouter, mesmo que a conversa ganhe um modelo depois", async () => {
  const chat = await conversationOnSteps();
  expect((await operations.view(chat, actor)).turns?.[0]?.answeredBy).toEqual({ provider: "openrouter" });
  // A marca do fim guarda o que o turno levou: um modelo que a conversa receba depois nao reescreve o passado.
  await query("UPDATE tasks SET data = json_set(data, '$.model', json($2)) WHERE id = $1",
    [chat, JSON.stringify({ provider: "openai", model: "gpt-6.2", effort: "low" })]);
  expect((await operations.view(chat, actor)).turns?.[0]?.answeredBy).toEqual({ provider: "openrouter" });
});

test("chat: a mensagem enviada com o turno anterior rodando espera por ele, e conversas diferentes rodam juntas", async () => {
  route = undefined;
  const started: string[] = [];
  const gates = new Map<string, () => void>();
  hermesReply = async (input) => {
    started.push(input.text);
    await new Promise<void>((resolve) => gates.set(input.text, resolve));
    return { text: `ok ${input.text}`, trace: hermesTrace };
  };

  const a = await say("a1");
  const b = await say("b1");
  const a2 = await say("a2", a);
  expect(a2).toBe(a);
  // Os dois primeiros turnos rodam ao mesmo tempo; o terceiro espera o primeiro e nem entra na fila ainda.
  await until(() => started.length === 2);
  expect([...started].sort()).toEqual(["a1", "b1"]);
  expect((await query("SELECT 1 FROM jobs WHERE kind = 'hermes-turn' AND status = 'queued'")).rows).toHaveLength(0);
  expect(await statusOf(a)).toBe("running");
  // O turno que espera aparece na conversa, na fila; o status da tarefa segue o turno que anda.
  expect(await operations.view(a, actor)).toMatchObject({
    turnId: "a2", status: "queued", turns: [{ id: "a1", status: "running" }, { id: "a2", status: "queued", text: "a2" }],
  });

  gates.get("a1")?.();
  await until(() => started.includes("a2"));
  // b1 segue rodando enquanto a2 comeca: nenhum turno de uma conversa atrapalha a outra.
  expect(started).toEqual(expect.arrayContaining(["a1", "b1", "a2"]));
  expect(await statusOf(b)).toBe("running");
  const keys = await query<{ concurrency_key: string | null }>("SELECT concurrency_key FROM jobs WHERE kind = 'hermes-turn' ORDER BY created_at, id");
  expect(keys.rows.map((row) => row.concurrency_key)).toEqual([a, b, a]);

  gates.get("b1")?.();
  gates.get("a2")?.();
  await jobs.idle();
  await drain();
  expect(await operations.view(a, actor)).toMatchObject({ status: "completed", turns: [{ id: "a1", status: "completed" }, { id: "a2", status: "completed", message: "ok a2" }] });
  expect(await operations.view(b, actor)).toMatchObject({ status: "completed", message: "ok b1" });
});

test("chat: reenviar a mesma mensagem nao abre outro turno", async () => {
  route = undefined;
  hermesReply = async () => ({ text: "ok", trace: hermesTrace });
  const first = await say("oi", undefined, "m1");
  expect(await say("oi", undefined, "m1")).toBe(first);
  await drain();
  const second = await say("de novo", first, "m2");
  expect(await say("de novo", first, "m2")).toBe(second);
  await drain();

  expect(await chats()).toEqual([first]);
  expect((await operations.view(first, actor)).turns?.map((turn) => turn.id)).toEqual(["m1", "m2"]);
  expect((await query("SELECT 1 FROM jobs WHERE kind = 'request-dispatch'")).rows).toHaveLength(2);
});

test("chat: cancelar fecha so o turno em andamento; o que esperava atras dele segue", async () => {
  route = undefined;
  const started: string[] = [];
  const gates = new Map<string, () => void>();
  hermesReply = async (input) => {
    started.push(input.text);
    if (input.text === "primeira") await new Promise<void>((resolve) => gates.set(input.text, resolve));
    return { text: `ok ${input.text}`, trace: hermesTrace };
  };
  const chat = await say("primeira", undefined, "m1");
  await say("segunda", chat, "m2");
  await until(() => started.includes("primeira"));

  const cancelled = await operations.cancel(chat, actor);
  expect(cancelled.turns).toMatchObject([{ id: "m1", status: "interrupted", errorCode: "cancelled" }, { id: "m2", status: "preparing" }]);
  // O turno cancelado acorda depois e nao fecha o turno seguinte.
  gates.get("primeira")?.();
  await drain();

  const view = await operations.view(chat, actor);
  expect(view).toMatchObject({ status: "completed", message: "ok segunda", turnId: "m2" });
  expect(view.turns).toMatchObject([
    { id: "m1", status: "interrupted", errorCode: "cancelled" },
    { id: "m2", status: "completed", message: "ok segunda" },
  ]);
  expect(view.turns?.[0]?.message).toBeUndefined();
  expect(started).toEqual(["primeira", "segunda"]);
});

test("chat: o turno que falha deixa a conversa failed e a mensagem seguinte a reabre", async () => {
  route = undefined;
  hermesReply = async () => { throw new HermesRequestError("caiu"); };
  const chat = await say("oi", undefined, "m1");
  await drain();
  // Falhou: fica para revisar mesmo com "Pular revisao" ligada, para a falha nao sumir da vista.
  expect(await operations.view(chat, actor)).toMatchObject({ status: "failed", situation: "to_review", skipReview: true, turns: [{ id: "m1", status: "failed" }] });

  hermesReply = async () => ({ text: "voltei", trace: hermesTrace });
  await say("e agora?", chat, "m2");
  const reopened = await operations.view(chat, actor);
  expect(reopened).toMatchObject({ status: "preparing" });
  expect(reopened.errorCode).toBeUndefined();
  await drain();
  expect(await operations.view(chat, actor)).toMatchObject({
    status: "completed", turns: [{ id: "m1", status: "failed" }, { id: "m2", status: "completed", message: "voltei" }],
  });
  expect((await operations.view(chat, actor)).errorCode).toBeUndefined();
});

test("chat: o segundo turno recebe o primeiro como contexto, na rota do Claude Code, na do Hermes e no agente de escrita", async () => {
  const resumes: Array<string | undefined> = [];
  modelReply = async (input) => {
    resumes.push(input.resume);
    await input.onSession?.("sess-1");
    return { text: `Modelo: ${input.text}`, trace: { ...hermesTrace, route: "model" } };
  };
  route = "config";
  configModel = { provider: "claude_code", model: "default", effort: "medium" };
  const model = await say("qual modelo você está usando?", undefined, "m1");
  await drain();
  await say("e o esforço?", model, "m2");
  await drain();
  // O Claude Code guarda a conversa na sessao dele: o segundo turno a retoma, sem as trocas de novo.
  expect(resumes).toEqual([undefined, "sess-1"]);

  const seen: Array<{ text: string; sessionId: string }> = [];
  hermesReply = async (input) => { seen.push({ text: input.text, sessionId: input.sessionId }); return { text: `Hermes: ${input.text}`, trace: hermesTrace }; };
  route = undefined;
  const hermes = await say("me conta uma piada", undefined, "h1");
  await drain();
  await say("e outra", hermes, "h2");
  await drain();
  // A sessao do Hermes e a conversa: os dois turnos chegam a ela.
  expect(seen).toEqual([
    { text: "me conta uma piada", sessionId: `braid-user-1-${hermes}` }, { text: "e outra", sessionId: `braid-user-1-${hermes}` },
  ]);

  route = "write";
  gateway.outputs.set("entity", entityAnswer({ tasks: [task("Reunião", "common", 12)] }));
  const writes = await say("reunião ao meio-dia", undefined, "w1");
  await drain();
  gateway.outputs.set("entity", entityAnswer({ tasks: [task("Retro", "common", 15)] }));
  await say("e uma retro às 15h", writes, "w2");
  await drain();
  const prompt = gateway.calls.filter((call) => call.schemaName === "entity").at(-1)?.user ?? "";
  expect(prompt).toContain("reunião ao meio-dia");
  expect(prompt).toContain("e uma retro às 15h");
  expect(gateway.calls.filter((call) => call.schemaName === "entity")[0]?.user).not.toContain("Conversa até aqui");
});

test("chat: a conversa nasce no projeto pedido, e uma mensagem com sessao que nao e conversa abre outra", async () => {
  route = undefined;
  hermesReply = async () => ({ text: "ok", trace: hermesTrace });
  const braid = await newProject("braid");
  const chat = await operations.start({ userId: "user-1", text: "oi", projectId: braid }, actor);
  await drain();
  await say("e agora?", chat);
  await drain();
  expect((await operations.view(chat, actor)).project.id).toBe(braid);

  // Uma sessao antiga (um pedido `request` ligado por follow_up) fica como esta: so de leitura.
  const old = await operations.startEdit({ userId: "user-1", text: "antigo", entityType: "task", entityId: "t1" }, actor);
  await drain();
  const fresh = await say("continuando", old);
  expect(fresh).not.toBe(old);
  expect((await operations.view(fresh, actor)).kind).toBe("chat");
  expect((await operations.view(old, actor)).kind).toBe("request");
});

test("chat: a conversa com o Hermes e uma tarefa chat; os turnos seguintes vao ao Hermes na mesma sessao, a do id da conversa", async () => {
  const seen: Array<{ text: string; sessionId: string }> = [];
  hermesReply = async (input) => { seen.push({ text: input.text, sessionId: input.sessionId }); return { text: `Hermes: ${input.text}`, trace: hermesTrace }; };

  const first = await operations.startHermes({ userId: "user-1", text: "oi", clientMessageId: "h1" }, actor);
  await drain();
  const second = await operations.startHermes({ userId: "user-1", text: "e agora?", sessionId: first.id, clientMessageId: "h2" }, actor);
  await drain();

  expect(second.id).toBe(first.id);
  expect(await chats()).toEqual([first.id]);
  expect((await query("SELECT 1 FROM tasks WHERE kind = 'request'")).rows).toHaveLength(0);
  expect(seen).toEqual([
    { text: "oi", sessionId: `braid-user-1-${first.id}` }, { text: "e agora?", sessionId: `braid-user-1-${first.id}` },
  ]);
  const view = await operations.view(first.id, actor);
  expect(view).toMatchObject({ kind: "chat", route: "hermes", status: "completed", turns: [{ id: "h1" }, { id: "h2" }] });
  expect(view.turns?.map((turn) => [turn.route, turn.message])).toEqual([["hermes", "Hermes: oi"], ["hermes", "Hermes: e agora?"]]);
  expect((await query("SELECT data->>'mode' AS mode FROM tasks WHERE id = $1", [first.id])).rows).toEqual([{ mode: "hermes" }]);
});

test("chat: a conversa no modo modelo guarda o provedor, o modelo e o esforco do primeiro turno e os usa em todos", async () => {
  const first = { provider: "claude_code", model: "default", effort: "low" } as const;
  const other = { provider: "claude_code", model: "default", effort: "high" } as const;
  const selections: ClaudeCodeTurnInput["selection"][] = [];
  modelReply = async (input) => { selections.push(input.selection); return { text: `Modelo: ${input.text}`, trace: { ...hermesTrace, route: "model" } }; };

  const opened = await operations.startModel({ userId: "user-1", text: "oi", clientMessageId: "m1", model: first }, actor);
  await drain();
  // O campo do chat pode ter mudado de escolha: a conversa segue com a do primeiro turno.
  await operations.startModel({ userId: "user-1", text: "e agora?", sessionId: opened.id, clientMessageId: "m2", model: other }, actor);
  await drain();

  expect(selections).toEqual([first, first]);
  expect(await operations.view(opened.id, actor)).toMatchObject({ kind: "chat", route: "model", model: first, turns: [{ id: "m1" }, { id: "m2" }] });
  expect((await query("SELECT data->>'mode' AS mode FROM tasks WHERE id = $1", [opened.id])).rows).toEqual([{ mode: "model" }]);
});

test("chat: a rota e da conversa; uma mensagem de outra rota abre outra conversa, no mesmo projeto", async () => {
  route = undefined;
  hermesReply = async (input) => ({ text: `Hermes: ${input.text}`, trace: hermesTrace });
  modelReply = async (input) => ({ text: `Modelo: ${input.text}`, trace: { ...hermesTrace, route: "model" } });
  const model = { provider: "claude_code", model: "default", effort: "low" } as const;
  const braid = await newProject("braid");

  const agenda = await operations.start({ userId: "user-1", text: "oi", projectId: braid }, actor);
  await drain();
  const hermes = await operations.startHermes({ userId: "user-1", text: "oi, Hermes", sessionId: agenda, clientMessageId: "h1" }, actor);
  await drain();
  const claude = await operations.startModel({ userId: "user-1", text: "oi, modelo", sessionId: hermes.id, clientMessageId: "m1", model }, actor);
  await drain();
  const back = await say("de volta", claude.id);
  await drain();

  expect(new Set([agenda, hermes.id, claude.id, back]).size).toBe(4);
  expect([hermes, claude].map((view) => view.project.id)).toEqual([braid, braid]);
  expect((await operations.view(agenda, actor)).turns).toHaveLength(1);
  // A mensagem da rota por passos continua a conversa da rota por passos.
  expect(await say("e mais", back)).toBe(back);
});

// ---- O titulo da conversa (spec 135, ticket 129 e rodada 2 D): nasce por codigo; o agente o melhora depois de um turno que deu certo. ----

const titleCalls = () => gateway.calls.filter((call) => call.schemaName === "chat_title");

test("titulo: ao fim do primeiro turno que da certo o agente troca o de codigo, igual nas tres rotas, e os turnos seguintes nao mexem", async () => {
  hermesReply = async (input) => ({ text: `Hermes: ${input.text}`, trace: hermesTrace });
  modelReply = async (input) => ({ text: `Modelo: ${input.text}`, trace: { ...hermesTrace, route: "model" } });
  configModel = { provider: "claude_code", model: "default", effort: "medium" };
  gateway.outputs.set("entity", entityAnswer({ tasks: [task("Reunião", "common", 12)] }));

  const titles: Array<[DispatchRoute | undefined, string]> = [["write", "Reunião de meio-dia"], [undefined, "Piada"], ["config", "Modelo em uso"]];
  for (const [which, title] of titles) {
    route = which;
    gateway.outputs.set("chat_title", { title });
    const text = `Monte isto com muitas palavras na rota ${which ?? "hermes"}`;
    const chat = await say(text, undefined, `t-${title}`);
    // Enquanto o turno nao termina o titulo e o de codigo: a mensagem sem enfeite, cortada em palavra.
    expect(await operations.view(chat, actor)).toMatchObject({ title: "Monte isto com muitas palavras na rota…" });
    await drain();
    expect(await operations.view(chat, actor)).toMatchObject({ status: "completed", title });

    gateway.outputs.set("chat_title", { title: "Outro nome" });
    await say("e depois?", chat, `u-${title}`);
    await drain();
    expect(await operations.view(chat, actor)).toMatchObject({ status: "completed", title });
  }
  expect(titleCalls()).toHaveLength(3);
  // O titulo usa o modelo do servidor: a escolha do usuario para a conversa nao vai nele.
  expect(titleCalls().every((call) => call.model === undefined)).toBe(true);
});

test("titulo: o de codigo tira saudacao e cortesia, e o modelo o troca so depois do turno", async () => {
  route = undefined;
  hermesReply = async (input) => ({ text: `Hermes: ${input.text}`, trace: hermesTrace });
  gateway.outputs.set("chat_title", { title: "Treinos da semana" });

  const chat = await say("Oi, bom dia! Por favor, você pode montar meus treinos da semana?", undefined, "g1");
  expect(await operations.view(chat, actor)).toMatchObject({ title: "Montar meus treinos da semana" });
  await drain();
  expect(await operations.view(chat, actor)).toMatchObject({ status: "completed", title: "Treinos da semana" });
});

test("titulo: o primeiro turno falha e nao enfileira; o segundo da certo, enfileira, e o modelo le a resposta dele", async () => {
  route = undefined;
  gateway.outputs.set("chat_title", { title: "Treinos da semana" });
  hermesReply = async () => { throw new HermesRequestError("caiu"); };

  const chat = await say("Oi, monte meus treinos da semana", undefined, "f1");
  await drain();
  expect(await operations.view(chat, actor)).toMatchObject({ status: "failed", title: "Monte meus treinos da semana" });
  expect((await jobStatuses()).filter((job) => job.kind === "chat-title")).toEqual([]);
  expect(titleCalls()).toHaveLength(0);

  hermesReply = async () => ({ text: "Treino montado.", trace: hermesTrace });
  await say("tente de novo", chat, "f2");
  await drain();
  expect(await operations.view(chat, actor)).toMatchObject({ status: "completed", title: "Treinos da semana" });
  expect((await jobStatuses()).filter((job) => job.kind === "chat-title")).toMatchObject([{ status: "succeeded" }]);
  expect(titleCalls()).toHaveLength(1);
  // A pergunta e a primeira mensagem; a resposta e a do turno que deu certo.
  expect(titleCalls()[0]?.user).toContain("Oi, monte meus treinos da semana");
  expect(titleCalls()[0]?.user).toContain("Treino montado.");

  // Um turno seguinte, com o nome ja trocado, nao enfileira.
  await say("e agora?", chat, "f3");
  await drain();
  expect(titleCalls()).toHaveLength(1);
});

test("titulo: o turno interrompido nao enfileira", async () => {
  route = undefined;
  hermesReply = async () => { throw new HermesRunInterruptedError("reiniciou"); };

  const chat = await say("Monte meus treinos", undefined, "i1");
  await drain();

  expect(await operations.view(chat, actor)).toMatchObject({ status: "interrupted", title: "Monte meus treinos" });
  expect(titleCalls()).toHaveLength(0);
});

test("titulo: o job que falha deixa o titulo por codigo e a conversa segue normal", async () => {
  route = undefined;
  hermesReply = async (input) => ({ text: `Hermes: ${input.text}`, trace: hermesTrace });
  gateway.outputs.delete("chat_title");
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

  const chat = await say("Monte meus treinos da semana", undefined, "m1");
  await drain();
  expect(await operations.view(chat, actor)).toMatchObject({ status: "completed", title: "Monte meus treinos da semana", message: "Hermes: Monte meus treinos da semana" });
  expect((await jobStatuses()).filter((job) => job.kind === "chat-title")).toMatchObject([{ status: "failed" }]);

  // A conversa continua: o proximo turno roda e nao pede titulo de novo.
  await say("e agora?", chat, "m2");
  await drain();
  expect(await operations.view(chat, actor)).toMatchObject({ status: "completed", title: "Monte meus treinos da semana", message: "Hermes: e agora?" });
  expect(titleCalls()).toHaveLength(1);
  warn.mockRestore();
});
