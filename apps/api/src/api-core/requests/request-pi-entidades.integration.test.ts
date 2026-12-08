import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { sql } from "@repo/sqlite";
import { getJobsEnv } from "../../config/env";
import { JobsService } from "../../infrastructure/jobs/jobs.service";
import { PiAgentExecutor } from "../../infrastructure/pi/pi-agent-executor";
import { callTool, fail, say, ScriptedPiProvider } from "../../infrastructure/pi/testing/scripted-pi-provider";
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
import { applyChangesTool } from "../agents/tools/apply-changes.tool";
import { queryEntitiesTool } from "../agents/tools/query-entities.tool";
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
import {
  dispatchAnswers, entityAnswer, FakeAgentFiles, ScriptedFoodParsing, scriptedJev, ScriptedStructuredGateway,
} from "./testing/request-test-kit";
import { VoiceTaskWorker } from "./voice-task-worker";

/**
 * O primeiro agente pi (spec #321, ticket #322) de ponta a ponta: a fila e o SQLite sao de verdade, o JEV e o modelo
 * (um provedor roteirizado dentro do pi) sao combinados. Com `entityProfile` ligado, `query` e `write` vao ao perfil
 * `entidades`, que roda numa sessao do pi com `query_entities` e `apply_changes`.
 */

let ctx: SqliteTestContext;
let jobs: JobsService;
let operations: RequestOperations;
let sessions: SqliteAgentSessionStore;
let requestStore: SqliteRequestStore;
let keys: Partial<Record<"openrouter", string>>;
let route: DispatchRoute | undefined = "write";
const provider = new ScriptedPiProvider();
const gateway = new ScriptedStructuredGateway();
const actor = { userId: "user-1" };
const other = { userId: "user-2" };

const TODAY = new Date().toISOString().slice(0, 10);
const iso = (hour: number) => `${TODAY}T${String(hour).padStart(2, "0")}:00:00-03:00`;
const task = (name: string, kind: string, hour: number, over: Record<string, unknown> = {}) => ({
  name, kind, status: null, priority: null, longRunning: false, startedAt: iso(hour), estimatedFinishAt: null,
  description: null, tags: [], subtaskOf: null, foods: null, foodName: null, ...over,
});
const { query: _query, ...noQuery } = entityAnswer();
/** Os argumentos de `apply_changes`: o que o agente de escrita devolvia, sem a consulta. */
const changes = (over: Partial<typeof noQuery> = {}) => ({ ...noQuery, ...over });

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
  const artifacts = new SqliteArtifactRepository(ctx.db);
  const repositories = { tasks, artifacts, recurrences: new SqliteRecurrenceRepository(ctx.db) };
  const artifactBuilder = new ArtifactBuilder(new SqliteWorkoutCatalog(ctx.db));
  const batchWriter = new SqliteEntityBatchWriter(ctx.db);
  const createTask = new CreateTaskUseCase(tasks, artifacts, artifactBuilder, batchWriter);
  const store = new SqliteRequestStore(database);
  requestStore = store;
  const scoped = new SqliteScopedSqlQuery(ctx.db);
  const projects = new SqliteProjectQuery(ctx.db);
  const runner = new RequestAgentRunner(gateway, { thoughts: store, reasoning: "low" });
  const foodParsing = new ScriptedFoodParsing();
  sessions = new SqliteAgentSessionStore(database);

  const applier = new EntityChangeApplier({ batchWriter, repositories, createTask, projects });
  const catalog = new ToolCatalog([queryEntitiesTool(scoped), applyChangesTool(applier, store)]);
  keys = { openrouter: "test-key" };
  const executor = new PiAgentExecutor({
    sessions, catalog, get keys() { return keys; }, configureRuntime: provider.configureRuntime,
  });

  const deps = { store, runner, batchWriter, repositories, createTask };
  operations = new RequestOperations(jobs, store, {
    dispatcher: new RequestDispatcher(store, scriptedJev(() => dispatchAnswers(route)).client, {
      candidates: new SqliteCandidateQuery(database), entityProfile: true,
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
  route = "write";
  keys = { openrouter: "test-key" };
  provider.script();
});

afterAll(async () => {
  await ctx?.stop();
});

/** A fila unica entregando os jobs ate nao sobrar nenhum pronto. */
async function drain(): Promise<void> {
  for (let round = 0; round < 50; round += 1) {
    await jobs.tick();
    await jobs.idle();
    const pending = await rows("SELECT 1 FROM jobs WHERE status IN ('queued', 'running') AND available_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now') LIMIT 1");
    if (pending.length === 0) break;
  }
}

test("criar: o pedido de escrita vai ao agente entidades, que grava pelo apply_changes e responde em texto", async () => {
  provider.script(
    callTool("apply_changes", changes({ tasks: [task("Reunião", "common", 15)] })),
    say("Registrei a reunião."),
  );

  const requestId = await operations.start({ userId: "user-1", text: "reunião às 15h" }, actor);
  await drain();

  const view = await operations.view(requestId, actor);
  expect(view).toMatchObject({ status: "completed", agent: "entidades", message: "Registrei a reunião." });
  expect(view.steps.map((step) => [step.agent, step.status])).toEqual([["entidades", "completed"]]);
  expect(view.entities.map((entity) => [entity.kind, entity.name, entity.operation])).toEqual([["task", "Reunião", "create"]]);
  expect((await rows("SELECT name FROM tasks WHERE actor = 'human'")).map((row) => row.name)).toEqual(["Reunião"]);
});

/** O que o pi mandou ao modelo na ultima ida: o resultado das ferramentas chega ali, como mensagens `toolResult`. */
const lastMessages = () => provider.requests.at(-1)?.messages.join("\n") ?? "";

test("o agente entidades enxerga exatamente duas ferramentas e nenhuma do pi nem do disco", async () => {
  provider.script(say("Nada a registrar."));
  await operations.start({ userId: "user-1", text: "bom dia" }, actor);
  await drain();

  expect(provider.requests).toHaveLength(1);
  expect([...(provider.requests[0]?.tools ?? [])].sort()).toEqual(["apply_changes", "query_entities"]);
  // As instrucoes do perfil, e so elas: nada de AGENTS.md nem de skills descobertos no disco.
  expect(provider.requests[0]?.systemPrompt).toContain("agente que REGISTRA, ALTERA e CONSULTA");
  expect(provider.requests[0]?.systemPrompt).not.toContain("AGENTS.md");
});

test("consultar: query_entities devolve as linhas da pessoa e o agente responde com elas", async () => {
  provider.script(callTool("apply_changes", changes({ tasks: [task("Reunião", "common", 12)] })), say("Registrado."));
  await operations.start({ userId: "user-1", text: "reunião ao meio-dia" }, actor);
  await drain();

  route = "query";
  provider.script(
    callTool("query_entities", { sql: "SELECT name FROM tasks ORDER BY name" }),
    say("Você tem a reunião."),
  );
  const requestId = await operations.start({ userId: "user-1", text: "o que tenho hoje?" }, actor);
  await drain();

  expect(await operations.view(requestId, actor)).toMatchObject({
    status: "completed", agent: "entidades", message: "Você tem a reunião.", entities: [],
  });
  expect(lastMessages()).toContain("Reunião");
});

test("query_entities so enxerga as linhas do dono do pedido", async () => {
  provider.script(callTool("apply_changes", changes({ tasks: [task("Segredo da outra pessoa", "common", 9)] })), say("Ok."));
  await operations.start({ userId: "user-2", text: "segredo às 9h" }, other);
  await drain();
  provider.script(callTool("apply_changes", changes({ tasks: [task("Reunião", "common", 12)] })), say("Ok."));
  await operations.start({ userId: "user-1", text: "reunião ao meio-dia" }, actor);
  await drain();

  route = "query";
  provider.script(callTool("query_entities", { sql: "SELECT name FROM tasks" }), say("Veja."));
  await operations.start({ userId: "user-1", text: "tudo" }, actor);
  await drain();

  expect(lastMessages()).toContain("Reunião");
  expect(lastMessages()).not.toContain("Segredo da outra pessoa");
});

test("query_entities recusa o que nao e um unico SELECT e nada e gravado", async () => {
  provider.script(callTool("apply_changes", changes({ tasks: [task("Reunião", "common", 12)] })), say("Ok."));
  await operations.start({ userId: "user-1", text: "reunião" }, actor);
  await drain();

  route = "query";
  provider.script(
    callTool("query_entities", { sql: "DELETE FROM tasks" }),
    callTool("query_entities", { sql: "SELECT 1; DROP TABLE tasks" }),
    say("Não consegui."),
  );
  const requestId = await operations.start({ userId: "user-1", text: "apaga tudo" }, actor);
  await drain();

  expect(await operations.view(requestId, actor)).toMatchObject({ status: "completed", message: "Não consegui." });
  expect(lastMessages()).toContain("Consulta recusada");
  expect((await rows("SELECT name FROM tasks WHERE actor = 'human'")).map((row) => row.name)).toEqual(["Reunião"]);
});

test("alterar: o id da lista de candidatos vale e a tarefa muda no mesmo passo", async () => {
  provider.script(callTool("apply_changes", changes({ tasks: [task("Reunião", "common", 12)] })), say("Ok."));
  const first = await operations.start({ userId: "user-1", text: "reunião ao meio-dia" }, actor);
  await drain();
  const [meeting] = (await operations.view(first, actor)).entities;

  const edit = { id: meeting?.id, name: null, kind: null, status: null, priority: null, startedAt: null, estimatedFinishAt: iso(14), finishedAt: null, description: null, location: null, tags: null, project: null, subtasks: [] };
  provider.script(callTool("apply_changes", changes({ taskEdits: [edit] })), say("Terminou às 14h."));
  const second = await operations.start({ userId: "user-1", text: "terminei a reunião às 14h", sessionId: first }, actor);
  await drain();

  expect(second).toBe(first);
  expect(await operations.view(second, actor)).toMatchObject({
    status: "completed", agent: "entidades", message: "Terminou às 14h.",
    entities: [{ kind: "task", id: meeting?.id, name: "Reunião", operation: "update" }],
  });
  // O agente viu a reuniao entre os candidatos do prompt.
  expect(provider.requests[0]?.messages.join("\n")).toContain(meeting?.id as string);
  expect((await rows("SELECT estimated_finish_at AS finish FROM tasks WHERE id = $1", [meeting?.id]))[0]?.finish).toBeTruthy();
});

test("apply_changes invalido volta ao agente como resultado da ferramenta e nada e gravado", async () => {
  const stranger = { id: "01ARZ3NDEKTSV4RRFFQ69G5FAV", name: "Outro", kind: null, status: null, priority: null, startedAt: null, estimatedFinishAt: null, finishedAt: null, description: null, location: null, tags: null, project: null, subtasks: [] };
  provider.script(
    // Cria uma tarefa e altera um id que o agente nunca viu: o lote inteiro e recusado.
    callTool("apply_changes", changes({ tasks: [task("Reunião", "common", 12)], taskEdits: [stranger] })),
    // Corrige: so a criacao.
    callTool("apply_changes", changes({ tasks: [task("Reunião", "common", 12)] })),
    say("Registrei a reunião."),
  );
  const requestId = await operations.start({ userId: "user-1", text: "reunião ao meio-dia" }, actor);
  await drain();

  expect(provider.requests[1]?.messages.join("\n")).toContain("id desconhecido");
  expect(await operations.view(requestId, actor)).toMatchObject({
    status: "completed", message: "Registrei a reunião.", entities: [{ kind: "task", name: "Reunião", operation: "create" }],
  });
  // So o segundo lote entrou: um unico registro.
  expect((await rows("SELECT name FROM tasks WHERE actor = 'human'")).map((row) => row.name)).toEqual(["Reunião"]);
});

test("o teto de idas ao modelo falha o passo com o motivo, sem cair no agente geral", async () => {
  route = "query";
  provider.script(...Array.from({ length: 9 }, () => callTool("query_entities", { sql: "SELECT 1" })));
  gateway.outputs.set("failure_explainer", { message: "O agente passou do limite de consultas." });
  const requestId = await operations.start({ userId: "user-1", text: "não para" }, actor);
  await drain();

  const view = await operations.view(requestId, actor);
  expect(view).toMatchObject({ status: "failed", agent: "entidades", route: "steps" });
  expect(view.steps.map((step) => [step.agent, step.status, step.errorCode])).toEqual([["entidades", "failed", "agent_model_calls"]]);
  // A sexta ida e a ultima: a setima nem e pedida ao modelo.
  expect(provider.requests).toHaveLength(6);
});

test("sem a chave do provedor o passo falha como indisponivel, com o aviso de sempre", async () => {
  keys = {};
  const requestId = await operations.start({ userId: "user-1", text: "reunião" }, actor);
  await drain();

  const view = await operations.view(requestId, actor);
  expect(view.steps.map((step) => [step.agent, step.status, step.errorCode])).toEqual([["entidades", "failed", "unavailable"]]);
  expect(view).toMatchObject({ status: "failed", message: "Não consegui concluir: registrando e consultando." });
  expect(provider.requests).toHaveLength(0);
});

test("a escolha da pessoa vira o modelo e o esforco da sessao; sem escolha, vale o padrao do perfil", async () => {
  provider.script(say("Sem escolha."));
  await operations.start({ userId: "user-1", text: "oi" }, actor);
  await drain();
  expect(provider.requests.map((request) => [request.model, request.reasoning])).toEqual([["google/gemini-4-neon", "low"]]);

  // Um modelo que o catalogo do pi ainda nao conhece usa os parametros de outro do mesmo provedor.
  provider.script(say("Com escolha."));
  await operations.start({ userId: "user-1", text: "oi de novo", model: { provider: "openrouter", model: "x-ai/grok-9", effort: "high" } }, actor);
  await drain();
  expect(provider.requests.map((request) => [request.model, request.reasoning])).toEqual([["x-ai/grok-9", "high"]]);
});

test("o que uma consulta mostrou num turno ainda vale como alvo no turno seguinte da conversa", async () => {
  provider.script(callTool("apply_changes", changes({ tasks: [task("Dentista", "common", 10)] })), say("Ok."));
  const created = await operations.start({ userId: "user-1", text: "dentista às 10h" }, actor);
  await drain();
  const [dentist] = (await operations.view(created, actor)).entities;
  // Fora da lista curta: so a consulta do primeiro turno mostra a tarefa ao agente.
  await rows("UPDATE tasks SET started_at = '2999-01-01T10:00:00.000Z', estimated_finish_at = '2999-01-01T11:00:00.000Z' WHERE id = $1", [dentist?.id]);

  route = "query";
  provider.script(callTool("query_entities", { sql: "SELECT id, name FROM tasks" }), say("Achei."));
  const first = await operations.start({ userId: "user-1", text: "tem dentista marcado?" }, actor);
  await drain();

  route = "write";
  const edit = { id: dentist?.id, name: "Dentista (remarcado)", kind: null, status: null, priority: null, startedAt: null, estimatedFinishAt: null, finishedAt: null, description: null, location: null, tags: null, project: null, subtasks: [] };
  provider.script(callTool("apply_changes", changes({ taskEdits: [edit] })), say("Renomeei."));
  const second = await operations.start({ userId: "user-1", text: "renomeia para remarcado", sessionId: first }, actor);
  await drain();

  expect(await operations.view(second, actor)).toMatchObject({
    status: "completed", entities: [{ kind: "task", id: dentist?.id, operation: "update" }],
  });
  expect((await rows("SELECT name FROM tasks WHERE id = $1", [dentist?.id]))[0]?.name).toBe("Dentista (remarcado)");
});

test("o passo cancelado nao aceita mais um lote do agente", async () => {
  const requestId = await operations.start({ userId: "user-1", text: "reunião" }, actor);
  await jobs.tick();
  await jobs.idle();
  const [step] = await requestStore.steps({ id: requestId });
  expect(step?.agent).toBe("entidades");
  await operations.cancel(requestId, actor);

  await expect(
    requestStore.recordStepEntities(undefined, { requestId, stepId: step?.id as string, entities: [{ kind: "task", id: "x", operation: "create" }] }),
  ).rejects.toThrow("no longer open");
});

test("a sessao do pi vira entradas session da tarefa, que as telas nao mostram, e o segundo turno le o historico", async () => {
  provider.script(say("Primeira resposta."));
  const first = await operations.start({ userId: "user-1", text: "primeira mensagem" }, actor);
  await drain();
  provider.script(say("Segunda resposta."));
  const second = await operations.start({ userId: "user-1", text: "segunda mensagem", sessionId: first }, actor);
  await drain();

  expect(second).toBe(first);
  const stored = await sessions.load(first);
  expect(stored[0]).toMatchObject({ type: "session" });
  expect(stored.filter((entry) => entry.type === "message").length).toBeGreaterThanOrEqual(4);
  // O segundo turno recebeu a primeira troca.
  expect(provider.requests[0]?.messages.join("\n")).toContain("Primeira resposta.");
  // Nenhuma entrada session aparece nas telas nem leva turno.
  const turnless = await rows("SELECT COUNT(*) AS n FROM task_entries WHERE kind = 'session' AND data->>'turnId' IS NOT NULL");
  expect(Number(turnless[0]?.n)).toBe(0);
  const view = await operations.view(first, actor);
  expect(view.turns).toHaveLength(2);
});

test("um erro do provedor falha o passo com o motivo e nao vira resposta", async () => {
  provider.script(fail("provedor fora do ar"));
  const requestId = await operations.start({ userId: "user-1", text: "reunião" }, actor);
  await drain();

  const view = await operations.view(requestId, actor);
  expect(view.steps.map((step) => [step.status, step.errorCode])).toEqual([["failed", "agent_provider"]]);
});
