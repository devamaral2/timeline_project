import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { sql } from "@repo/sqlite";
import { getJobsEnv } from "../../config/env";
import { JobsService } from "../../infrastructure/jobs/jobs.service";
import { PiAgentExecutor } from "../../infrastructure/pi/pi-agent-executor";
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
import { agentFileTools } from "../agents/tools/agent-files.tools";
import { applyChangesTool } from "../agents/tools/apply-changes.tool";
import { queryEntitiesTool } from "../agents/tools/query-entities.tool";
import { ChatTitleWorker } from "./chat-title-worker";
import { EntityChangeApplier } from "./entity-change-applier";
import { HermesTurnWorker } from "./hermes-turn-worker";
import { JevUnavailableError, type JevResult } from "./jev.client";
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
import { RequestTargetEditWorker } from "./request-target-edit-worker";
import {
  confident, dispatchAnswers, FakeAgentFiles, ScriptedFoodParsing, scriptedJev, ScriptedStructuredGateway,
} from "./testing/request-test-kit";
import { VoiceTaskWorker } from "./voice-task-worker";

/**
 * O agente geral no lugar do Hermes (spec #321, ticket #324) de ponta a ponta: a fila e o SQLite sao de verdade, o JEV e
 * o modelo (um provedor roteirizado dentro do pi) sao combinados. Com `generalProfile` ligado, tudo o que ia ao Hermes
 * vai ao perfil `geral`, que roda como passo do turno.
 */

let ctx: SqliteTestContext;
let jobs: JobsService;
let operations: RequestOperations;
let keys: Partial<Record<"openrouter", string>>;
let jev: () => JevResult | Error = () => dispatchAnswers();
let jevAsked = 0;
const provider = new ScriptedPiProvider();
const gateway = new ScriptedStructuredGateway();
const hermesCalls: string[] = [];
const actor = { userId: "user-1" };
const other = { userId: "user-2" };
/** O dono das integracoes (`AGENT_OWNER_USER_ID`): so ele tem as ferramentas de arquivo e os perfis do dono. */
const OWNER = "user-1";
const SKILL = "hermes/skills/agenda/SKILL.md";
const SKILL_TEXT = "---\nname: agenda\ndescription: regras da agenda\n---\n# Agenda\nSeja breve.";
const files = new FakeAgentFiles();
/** Os perfis que o teste torna so do dono, para o `forbidden` das outras contas. */
const ownerOnlyProfiles = new Set<string>();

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
  const scoped = new SqliteScopedSqlQuery(ctx.db);
  const projects = new SqliteProjectQuery(ctx.db);
  const runner = new RequestAgentRunner(gateway, { thoughts: store, reasoning: "low" });
  const foodParsing = new ScriptedFoodParsing();
  const sessions = new SqliteAgentSessionStore(database);

  const applier = new EntityChangeApplier({ batchWriter, repositories, createTask, projects });
  const catalog = new ToolCatalog([queryEntitiesTool(scoped), applyChangesTool(applier, store), ...agentFileTools(files)]);
  keys = { openrouter: "test-key" };
  const executor = new PiAgentExecutor({
    sessions, catalog, get keys() { return keys; }, configureRuntime: provider.configureRuntime, ownerUserId: OWNER,
  });

  const deps = { store, runner, batchWriter, repositories, createTask };
  operations = new RequestOperations(jobs, store, {
    dispatcher: new RequestDispatcher(store, scriptedJev(() => { jevAsked += 1; return jev(); }).client, {
      candidates: new SqliteCandidateQuery(database), entityProfile: true, generalProfile: true,
    }),
    entity: new RequestEntityWorker({ ...deps, sql: scoped, projects }),
    edit: new RequestEditWorker(deps),
    query: new RequestQueryWorker({ store, runner, sql: scoped, projects }),
    finalizer: new RequestFinalizer({ store, runner }),
    editTarget: new RequestEditTargetWorker({
      store, repositories, files: new FakeAgentFiles(), failureText: (code) => uiConfig.targetFailed[code],
    }),
    targetEdit: new RequestTargetEditWorker({ ...deps, foodParsing, artifactBuilder, files: new FakeAgentFiles() }),
    hermes: new HermesTurnWorker(store, { chat: async (input) => { hermesCalls.push(input.text); throw new Error("sem Hermes"); } }),
    model: new ModelTurnWorker(store, { chat: async () => { throw new Error("sem modelo"); } }),
    voice: new VoiceTaskWorker({ store, parsing: { parseCommand: async () => { throw new Error("sem voz"); } }, createTask, batchWriter }),
    title: new ChatTitleWorker({ store, runner }),
    food: new GenerateFoodUseCase(artifacts, foodParsing),
    profile: new RequestProfileWorker({
      store, executor, projects, ownerUserId: OWNER,
      profile: (name) => (ownerOnlyProfiles.has(name) ? { ...loadAgentProfile(name), users: "owner" as const } : loadAgentProfile(name)),
    }),
  });
  operations.startHandlers();
}, 120000);

beforeEach(async () => {
  await ctx.reset();
  gateway.outputs.clear();
  gateway.outputs.set("chat_title", { title: "Título do agente" });
  gateway.calls.length = 0;
  gateway.failure = undefined;
  jev = () => dispatchAnswers();
  keys = { openrouter: "test-key" };
  hermesCalls.length = 0;
  jevAsked = 0;
  ownerOnlyProfiles.clear();
  files.texts.clear();
  files.written.length = 0;
  files.texts.set(SKILL, SKILL_TEXT);
  // Um arquivo fora de perfis e skills: se uma ferramenta o alcancasse, o teste veria o segredo.
  files.texts.set("apps/api/.env", "SEGREDO=1");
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

const FALLBACKS: { reason: string; text: string; answer: () => JevResult | Error }[] = [
  { reason: "nenhum yes (tarefa de agente)", text: "me conta uma piada", answer: () => dispatchAnswers() },
  { reason: "yes incerto", text: "reunião às 15h", answer: () => dispatchAnswers("write", { write: confident("yes", 0.2) }) },
  { reason: "mais de um yes", text: "o que tenho hoje e anota uma ideia", answer: () => dispatchAnswers("write", { query: confident("yes") }) },
  { reason: "JEV fora do ar", text: "reunião às 15h", answer: () => new JevUnavailableError("provider") },
  { reason: "prefixo fallback:", text: "fallback: me conta uma piada", answer: () => new Error("o JEV nem e consultado") },
];

for (const { reason, text, answer } of FALLBACKS) {
  test(`fallback (${reason}): o turno vai ao agente geral, como passo, e nunca ao Hermes`, async () => {
    jev = answer;
    provider.script(say("Aqui vai."));

    const requestId = await operations.start({ userId: "user-1", text }, actor);
    await drain();

    const view = await operations.view(requestId, actor);
    expect(view).toMatchObject({ status: "completed", route: "steps", agent: "geral", message: "Aqui vai." });
    expect(view.steps.map((step) => [step.agent, step.status])).toEqual([["geral", "completed"]]);
    expect(hermesCalls).toEqual([]);
    expect(provider.requests).toHaveLength(1);
    // O prefixo nao vai ao agente: so o pedido.
    expect(provider.requests[0]?.messages.join("\n")).not.toContain("fallback:");
  });
}

test("o agente geral grava pelo apply_changes e o turno mostra a previa do que ele criou", async () => {
  jev = () => dispatchAnswers();
  const task = {
    name: "Ligar para o dentista", kind: "common", status: "todo", priority: null, longRunning: false, startedAt: null,
    estimatedFinishAt: null, description: null, location: null, tags: [], project: null, subtaskOf: null, foods: null, foodName: null,
  };
  provider.script(
    callTool("apply_changes", { tasks: [task], artifacts: [], series: [], taskEdits: [], artifactEdits: [], seriesEdits: [] }),
    say("Registrei."),
  );

  const requestId = await operations.start({ userId: "user-1", text: "me lembra de ligar para o dentista" }, actor);
  await drain();

  const view = await operations.view(requestId, actor);
  expect(view).toMatchObject({ status: "completed", agent: "geral" });
  expect(view.entities.map((entity) => [entity.kind, entity.name, entity.operation])).toEqual([["task", "Ligar para o dentista", "create"]]);
});

test("/hermes e apelido de /geral: o pedido vai direto ao agente geral, sem o JEV, e o turno seguinte continua a conversa", async () => {
  provider.script(say("Oi, sou o geral."), say("Continuando."));

  const first = await operations.startHermes({ userId: "user-1", text: "oi" }, actor);
  await drain();
  const second = await operations.startHermes({ userId: "user-1", text: "e agora?", sessionId: first.id }, actor);
  await drain();

  expect(second.id).toBe(first.id);
  expect(await operations.view(first.id, actor)).toMatchObject({
    status: "completed", route: "steps", agent: "geral", message: "Continuando.",
  });
  expect(jevAsked).toBe(0);
  expect(hermesCalls).toEqual([]);
  // A segunda ida do modelo ja traz a primeira no historico: uma conversa, uma sessao.
  expect(provider.requests[1]?.messages.join("\n")).toContain("Oi, sou o geral.");
});

test("a pessoa dona tem as ferramentas de arquivo; outra pessoa nao tem, e o geral dela segue funcionando", async () => {
  provider.script(say("Dono."));
  await operations.start({ userId: "user-1", text: "oi" }, actor);
  await drain();
  const ownerTools = [...(provider.requests[0]?.tools ?? [])].sort();
  provider.script(say("Outra pessoa."));
  const requestId = await operations.start({ userId: "user-2", text: "oi" }, other);
  await drain();

  expect(ownerTools).toEqual(["apply_changes", "query_entities", "read_agent_file", "write_agent_file"]);
  expect([...(provider.requests[0]?.tools ?? [])].sort()).toEqual(["apply_changes", "query_entities"]);
  expect(await operations.view(requestId, other)).toMatchObject({ status: "completed", agent: "geral", message: "Outra pessoa." });
});

test("um perfil so do dono devolve forbidden para as outras contas e nem chama o modelo", async () => {
  ownerOnlyProfiles.add("geral");
  const requestId = await operations.start({ userId: "user-2", text: "oi" }, other);
  await drain();

  const view = await operations.view(requestId, other);
  expect(view.steps.map((step) => [step.agent, step.status, step.errorCode])).toEqual([["geral", "failed", "forbidden"]]);
  expect(provider.requests).toHaveLength(0);
});

test("o pedido de alteracao de skill: o geral le o arquivo, grava o texto novo e preserva o cabecalho", async () => {
  const edited = SKILL_TEXT.replace("Seja breve.", "Seja breve e educado.");
  provider.script(
    callTool("read_agent_file", { path: SKILL }),
    callTool("write_agent_file", { path: SKILL, text: edited }),
    say("Acrescentei a educação."),
  );

  const view = await operations.startHermes({ userId: "user-1", text: `Altere ${SKILL}: seja educado` }, actor);
  await drain();

  expect(await operations.view(view.id, actor)).toMatchObject({ status: "completed", agent: "geral", message: "Acrescentei a educação." });
  expect(provider.requests[1]?.messages.join("\n")).toContain("Seja breve.");
  expect(files.written).toEqual([{ path: SKILL, text: edited }]);
});

test("as ferramentas de arquivo so alcancam arquivos de perfil e de skill, nunca outro caminho", async () => {
  provider.script(
    callTool("read_agent_file", { path: "apps/api/.env" }),
    callTool("read_agent_file", { path: "hermes/skills/../../apps/api/.env" }),
    callTool("write_agent_file", { path: "apps/api/.env", text: "SEGREDO=2" }),
    callTool("write_agent_file", { path: SKILL, text: "sem cabecalho" }),
    say("Não deu."),
  );

  const view = await operations.startHermes({ userId: "user-1", text: "mexe no .env" }, actor);
  await drain();

  const seen = provider.requests.at(-1)?.messages.join("\n") ?? "";
  expect(seen).not.toContain("SEGREDO=1");
  expect(seen).toContain("Caminho recusado");
  expect(seen).toContain("cabeçalho");
  expect(files.written).toEqual([]);
  expect(files.texts.get("apps/api/.env")).toBe("SEGREDO=1");
  expect(await operations.view(view.id, actor)).toMatchObject({ status: "completed", message: "Não deu." });
});

const TODAY = new Date().toISOString().slice(0, 10);
const newTask = (name: string, hour: number) => ({
  name, kind: "common", status: null, priority: null, longRunning: false, startedAt: `${TODAY}T${String(hour).padStart(2, "0")}:00:00-03:00`,
  estimatedFinishAt: null, description: null, location: null, tags: [], project: null, subtaskOf: null, foods: null, foodName: null,
});
const changes = (over: Record<string, unknown> = {}) => ({ tasks: [], artifacts: [], series: [], taskEdits: [], artifactEdits: [], seriesEdits: [], ...over });

test("o historico e um so por conversa: o turno do geral ve o que o do entidades fez e pode altera-lo", async () => {
  jev = () => dispatchAnswers("write");
  provider.script(callTool("apply_changes", changes({ tasks: [newTask("Reunião", 15)] })), say("Registrei a reunião."));
  const first = await operations.start({ userId: "user-1", text: "reunião às 15h" }, actor);
  await drain();
  const [meeting] = (await operations.view(first, actor)).entities;
  // Fora da lista curta do turno seguinte: so o historico da sessao mostra o id ao agente.
  await rows("UPDATE tasks SET started_at = '2999-01-01T10:00:00.000Z', estimated_finish_at = '2999-01-01T11:00:00.000Z' WHERE id = $1", [meeting?.id]);

  jev = () => dispatchAnswers();
  const edit = { id: meeting?.id, name: "Reunião de planejamento", kind: null, status: null, priority: null, startedAt: null, estimatedFinishAt: null, finishedAt: null, description: null, location: null, tags: null, project: null, subtasks: [] };
  provider.script(callTool("apply_changes", changes({ taskEdits: [edit] })), say("Renomeei."));
  const second = await operations.start({ userId: "user-1", text: "renomeia aquela reunião para planejamento", sessionId: first }, actor);
  await drain();

  expect(second).toBe(first);
  const view = await operations.view(first, actor);
  expect(view).toMatchObject({ status: "completed", agent: "geral", message: "Renomeei." });
  expect(view.entities.map((entity) => [entity.name, entity.operation])).toEqual([["Reunião de planejamento", "update"]]);
  // O geral recebeu o turno do entidades no historico.
  expect(provider.requests[0]?.messages.join("\n")).toContain("Registrei a reunião.");
  expect((await rows("SELECT name FROM tasks WHERE actor = 'human'")).map((row) => row.name)).toEqual(["Reunião de planejamento"]);
});
