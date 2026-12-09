import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { sql } from "@repo/sqlite";
import { Artifact } from "../../domain";
import { getJobsEnv } from "../../config/env";
import { JobsService } from "../../infrastructure/jobs/jobs.service";
import { PiAgentExecutor } from "../../infrastructure/pi/pi-agent-executor";
import { callTool, SCRIPTED_MODEL, say, ScriptedPiProvider } from "../../infrastructure/pi/testing/scripted-pi-provider";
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
import { ToolCatalog, type AgentTool } from "../agents/agent-tool";
import { ScriptedWebSearch } from "../agents/testing/scripted-web-search";
import { fetchPageTool, webSearchTool } from "../agents/tools/web.tool";
import { agentFileTools } from "../agents/tools/agent-files.tools";
import { agendaReadTools } from "../agents/tools/agenda-read.tools";
import { emailTools } from "../agents/tools/email.tools";
import { readFitFileTool } from "../agents/tools/fit.tool";
import { ArtifactWorkoutImports } from "../fit/workout-imports";
import { InMemoryMailbox } from "../email/testing/in-memory-mailbox";
import { SaveEmailSummaryUseCase } from "../email/save-email-summary.usecase";
import { agendaWriteTools } from "../agents/tools/agenda-writes.tools";
import { whatsAppReadTools } from "../agents/tools/whatsapp.tools";
import { InMemoryWhatsAppStore } from "../whatsapp/testing/whatsapp-test-kit";
import { MaterializeRecurrencesUseCase } from "../recurrences/materialize-recurrences.usecase";
import { CreateScheduledTaskUseCase } from "../scheduled-tasks/create-scheduled-task.usecase";
import { ConversationActionsFromUseCases } from "./conversation-actions";
import { agendaReaders, agendaWriters, type AgendaUseCases } from "../../server/agenda-ports";
import { createDailyReading } from "../../server/request-workers";
import { GetArtifactUseCase } from "../../features/get-artifact/get-artifact.usecase";
import { GetRecurrenceUseCase } from "../../features/get-recurrence/get-recurrence.usecase";
import { GetTaskUseCase } from "../../features/get-task/get-task.usecase";
import { ListAgendaTasksUseCase } from "../../features/list-agenda-tasks/list-agenda-tasks.usecase";
import { ListArtifactsUseCase } from "../../features/list-artifacts/list-artifacts.usecase";
import { ListProjectsUseCase } from "../../features/list-projects/list-projects.usecase";
import { ListRecurrencesUseCase } from "../../features/list-recurrences/list-recurrences.usecase";
import { ListTrackedTasksUseCase } from "../../features/list-tracked-tasks/list-tracked-tasks.usecase";
import { SaveSleepNightUseCase } from "../../features/save-sleep-night/save-sleep-night.usecase";
import { SaveWhatsAppSummaryUseCase } from "../../features/save-whatsapp-summary/save-whatsapp-summary.usecase";
import { SaveWorkoutUseCase } from "../../features/save-workout/save-workout.usecase";
import { SetConversationProjectUseCase } from "../../features/set-conversation-project/set-conversation-project.usecase";
import { SetConversationSkipReviewUseCase } from "../../features/set-conversation-skip-review/set-conversation-skip-review.usecase";
import { SqliteArtifactTaskLinkQuery } from "../../infrastructure/persistence/artifacts/queries/sqlite-artifact-task-link.query";
import { SqliteProjectRepository } from "../../infrastructure/persistence/projects/sqlite-project.repository";
import { SqliteScheduledTasks } from "../../infrastructure/persistence/scheduled-tasks/sqlite-scheduled-tasks";
import { SqliteTaskCardQuery } from "../../infrastructure/persistence/tasks/queries/sqlite-task-card.query";
import { SqliteTaskRequestLinkQuery } from "../../infrastructure/persistence/tasks/queries/sqlite-task-request-link.query";
import { SqliteTaskRelations } from "../../infrastructure/persistence/tasks/relations/sqlite-task-relations";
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
let keys: Partial<Record<"openrouter" | "anthropic" | "openai", string>>;
let jev: () => JevResult | Error = () => dispatchAnswers();
let jevAsked = 0;
const provider = new ScriptedPiProvider({ providers: ["anthropic", "openai"] });
const gateway = new ScriptedStructuredGateway();
const hermesCalls: string[] = [];
const actor = { userId: "user-1" };
const other = { userId: "user-2" };
/** O dono das integracoes (`AGENT_OWNER_USER_ID`): so ele tem as ferramentas de arquivo e os perfis do dono. */
const OWNER = "user-1";
const SKILL = "hermes/skills/agenda/SKILL.md";
const SKILL_TEXT = "---\nname: agenda\ndescription: regras da agenda\n---\n# Agenda\nSeja breve.";
const files = new FakeAgentFiles();
const transcriptions: [string, string][] = [];
let compaction: { reserveTokens: number; keepRecentTokens: number } | undefined;
/** A leitura de projetos espera este portao: o teste de cancelamento segura o agente dentro da ferramenta. */
let readersGate: Promise<void> = Promise.resolve();
let listProjectsCalls = 0;

async function waitFor(done: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200 && !done(); attempt += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  expect(done()).toBe(true);
}
const EMAIL_TOOLS = ["download_attachment", "get_email", "read_fit_file", "save_email_summary", "search_emails"];
const WHATSAPP_TOOLS = ["list_whatsapp_chats", "read_whatsapp_chat", "save_whatsapp_summary"];
const OWNER_ONLY = ["read_agent_file", "write_agent_file", ...EMAIL_TOOLS, ...WHATSAPP_TOOLS];
/** Exatamente as ferramentas do perfil geral. */
const GERAL_TOOLS = [
  "apply_changes", "create_scheduled_task", "get_artifact", "get_recurrence", "get_task", "list_agenda_tasks", "list_artifacts",
  "fetch_page", "list_projects", "list_recurrences", "list_tracked_tasks", "query_entities", "read_agent_file", "save_sleep_night",
  "save_workout", "search_places", "send_conversation_to_review", "set_conversation_project",
  "web_search", "write_agent_file", ...EMAIL_TOOLS, ...WHATSAPP_TOOLS,
].sort();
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

  // O pedido de transcricao do YouTube: sem rede nem servico local, o falso so registra o pedido e guarda o artefato.
  const applier = new EntityChangeApplier({
    batchWriter, repositories, createTask, projects,
    transcribe: async (url, userId) => {
      transcriptions.push([url, userId]);
      const doc = Artifact.create({ userId, name: "Vídeo do YouTube", data: { body: "Transcrição na fila" } });
      await artifacts.save(doc);
      return doc.id;
    },
  });
  // Os mesmos casos de uso da composicao, sobre o SQLite de verdade; so a busca de lugares e falsa (nao ha rede).
  const taskCardQuery = new SqliteTaskCardQuery(database);
  const linkQuery = new SqliteArtifactTaskLinkQuery(database);
  const recurrencesRepository = repositories.recurrences;
  const materialize = new MaterializeRecurrencesUseCase(recurrencesRepository, artifacts);
  const dailyReading = createDailyReading({ cards: taskCardQuery, artifacts, artifactBuilder, createTask, batchWriter, recurrences: materialize });
  const taskRelations = new SqliteTaskRelations();
  const listArtifacts = new ListArtifactsUseCase(artifacts, linkQuery, projects);
  const use: AgendaUseCases = {
    getTask: new GetTaskUseCase(tasks, artifacts, recurrencesRepository, new SqliteTaskRequestLinkQuery(database), projects),
    getArtifact: new GetArtifactUseCase(artifacts, linkQuery, projects),
    getRecurrence: new GetRecurrenceUseCase(recurrencesRepository),
    listAgendaTasks: new ListAgendaTasksUseCase(taskCardQuery, materialize),
    listTrackedTasks: new ListTrackedTasksUseCase(taskCardQuery, materialize),
    listArtifacts,
    listRecurrences: new ListRecurrencesUseCase(recurrencesRepository),
    listProjects: {
      execute: async (...args: Parameters<ListProjectsUseCase["execute"]>) => {
        listProjectsCalls += 1;
        await readersGate;
        return new ListProjectsUseCase(projects).execute(...args);
      },
    },
    searchPlaces: { execute: async () => [] },
    saveWorkout: new SaveWorkoutUseCase(artifacts, linkQuery, tasks, batchWriter, projects, new SqliteProjectRepository(database)),
    saveSleepNight: new SaveSleepNightUseCase(artifacts, linkQuery, tasks, createTask, batchWriter),
    saveWhatsAppSummary: new SaveWhatsAppSummaryUseCase(dailyReading, taskRelations),
    createScheduledTask: new CreateScheduledTaskUseCase(new SqliteScheduledTasks(database)),
  };
  const conversation = new ConversationActionsFromUseCases(
    new SetConversationProjectUseCase(store, projects), new SetConversationSkipReviewUseCase(store), projects,
  );
  const catalog = new ToolCatalog([
    queryEntitiesTool(scoped), applyChangesTool(applier, store), webSearchTool(new ScriptedWebSearch()), fetchPageTool(new ScriptedWebSearch()),
    ...agentFileTools(files),
    ...agendaReadTools(agendaReaders(use)), ...agendaWriteTools({ writers: agendaWriters(use), conversation, store }),
    ...emailTools({
      mailbox: new InMemoryMailbox(), store,
      saver: new SaveEmailSummaryUseCase(taskCardQuery, artifacts, artifactBuilder, createTask, batchWriter),
    }),
    readFitFileTool({ mailbox: new InMemoryMailbox(), imports: new ArtifactWorkoutImports(artifacts) }) as unknown as AgentTool,
    ...whatsAppReadTools(new InMemoryWhatsAppStore()),
  ]);
  keys = { openrouter: "test-key", anthropic: "test-key", openai: "test-key" };
  const executor = new PiAgentExecutor({
    sessions, catalog, get keys() { return keys; }, configureRuntime: provider.configureRuntime, ownerUserId: OWNER,
    get compaction() { return compaction; },
  });

  const deps = { store, runner, batchWriter, repositories, createTask };
  operations = new RequestOperations(jobs, store, {
    dispatcher: new RequestDispatcher(store, scriptedJev(() => { jevAsked += 1; return jev(); }).client, {
      candidates: new SqliteCandidateQuery(database), entityProfile: true, generalProfile: true,
      model: async () => ({ provider: "openai" as const, model: SCRIPTED_MODEL, effort: "medium" as const }),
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
    model: new ModelTurnWorker(store, { general: true }),
    voice: new VoiceTaskWorker({ store, parsing: { parseCommand: async () => { throw new Error("sem voz"); } }, createTask, batchWriter }),
    title: new ChatTitleWorker({ store, runner }),
    food: new GenerateFoodUseCase(artifacts, foodParsing),
    hermesViaGeneral: true,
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
  keys = { openrouter: "test-key", anthropic: "test-key", openai: "test-key" };
  hermesCalls.length = 0;
  transcriptions.length = 0;
  compaction = undefined;
  readersGate = Promise.resolve();
  listProjectsCalls = 0;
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

  const first = await operations.startHermes({ userId: "user-1", text: "oi", clientMessageId: "h1" }, actor);
  await drain();
  const second = await operations.startHermes({ userId: "user-1", text: "e agora?", sessionId: first.id, clientMessageId: "h2" }, actor);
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

  expect(ownerTools).toEqual(GERAL_TOOLS);
  expect([...(provider.requests[0]?.tools ?? [])].sort()).toEqual(GERAL_TOOLS.filter((name) => !OWNER_ONLY.includes(name)));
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

  const view = await operations.startHermes({ userId: "user-1", text: `Altere ${SKILL}: seja educado`, clientMessageId: "h3" }, actor);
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

  const view = await operations.startHermes({ userId: "user-1", text: "mexe no .env", clientMessageId: "h4" }, actor);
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

const FAR_FROM = "2999-01-01T00:00:00-03:00";
const FAR_TO = "2999-01-02T00:00:00-03:00";

test("leitura ampla: list_agenda_tasks mostra so a agenda da pessoa e o id lido vale como alvo de apply_changes", async () => {
  jev = () => dispatchAnswers("write");
  provider.script(callTool("apply_changes", changes({ tasks: [newTask("Reunião", 15)] })), say("Ok."));
  const created = await operations.start({ userId: "user-1", text: "reunião às 15h" }, actor);
  await drain();
  const [meeting] = (await operations.view(created, actor)).entities;
  provider.script(callTool("apply_changes", changes({ tasks: [newTask("Segredo", 9)] })), say("Ok."));
  await operations.start({ userId: "user-2", text: "segredo às 9h" }, other);
  await drain();
  await rows("UPDATE tasks SET started_at = '2999-01-01T10:00:00.000Z', estimated_finish_at = '2999-01-01T11:00:00.000Z'");

  // Outra conversa, sem historico: so a leitura mostra o id da reuniao ao agente.
  jev = () => dispatchAnswers();
  const edit = { id: meeting?.id, name: "Reunião de planejamento", kind: null, status: null, priority: null, startedAt: null, estimatedFinishAt: null, finishedAt: null, description: null, location: null, tags: null, project: null, subtasks: [] };
  provider.script(
    callTool("list_agenda_tasks", { from: FAR_FROM, to: FAR_TO }),
    callTool("apply_changes", changes({ taskEdits: [edit] })),
    say("Renomeei."),
  );
  const requestId = await operations.start({ userId: "user-1", text: "renomeia a reunião do ano 2999" }, actor);
  await drain();

  const seen = provider.requests[1]?.messages.join("\n") ?? "";
  expect(seen).toContain("Reunião");
  expect(seen).not.toContain("Segredo");
  expect(await operations.view(requestId, actor)).toMatchObject({
    status: "completed", agent: "geral", entities: [{ name: "Reunião de planejamento", operation: "update" }],
  });
});

test("list_projects e get_task respondem pelo dono do pedido; o que e de outra pessoa nao aparece", async () => {
  jev = () => dispatchAnswers("write");
  provider.script(callTool("apply_changes", changes({ tasks: [newTask("Segredo", 9)] })), say("Ok."));
  const secret = await operations.start({ userId: "user-2", text: "segredo às 9h" }, other);
  await drain();
  const [secretTask] = (await operations.view(secret, other)).entities;

  jev = () => dispatchAnswers();
  provider.script(callTool("list_projects", {}), callTool("get_task", { taskId: secretTask?.id }), say("Vi."));
  await operations.start({ userId: "user-1", text: "meus projetos e aquela tarefa" }, actor);
  await drain();

  const seen = provider.requests.at(-1)?.messages.join("\n") ?? "";
  expect(seen).toContain("diario");
  expect(seen).not.toContain("Segredo");
});

test("save_sleep_night e save_workout gravam pelos casos de uso e ligam o artefato e a tarefa ao passo", async () => {
  provider.script(
    callTool("save_sleep_night", { date: "2026-12-02", trackedSleepTime: 420, score: 80, bedtime: "23:30", wakeTime: "06:30" }),
    callTool("save_workout", { type: "free_training", startedAt: "2026-12-02T07:00:00-03:00", durationSeconds: 2400, avgHeartRateBpm: 130 }),
    say("Guardei a noite e o treino."),
  );
  const requestId = await operations.start({ userId: "user-1", text: "dormi 7h, nota 80, e treinei 40 min às 7h" }, actor);
  await drain();

  const view = await operations.view(requestId, actor);
  expect(view).toMatchObject({ status: "completed", agent: "geral", message: "Guardei a noite e o treino." });
  expect(view.entities.map((entity) => [entity.kind, entity.operation]).sort()).toEqual(
    [["artifact", "create"], ["artifact", "create"], ["task", "create"], ["task", "create"]],
  );
  expect((await rows("SELECT type FROM artifacts WHERE type <> 'workout' ORDER BY type")).map((row) => row.type)).toEqual(["free_training", "sleep"]);
  // O modelo da sessao assina o que o agente escreve.
  expect((await rows("SELECT model->>'model' AS model FROM artifacts WHERE type IN ('sleep', 'free_training') ORDER BY type")).map((row) => row.model))
    .toEqual(["google/gemini-4-neon", "google/gemini-4-neon"]);
});

test("save_whatsapp_summary guarda o resumo na leitura diaria e o mostra na previa do turno", async () => {
  provider.script(
    callTool("save_whatsapp_summary", { title: "Conversas de hoje", markdown: "Dia calmo.\n\n## Para saber\n\n### Ana\nDe: Ana · 10:00\nMandou a foto." }),
    say("Resumo guardado."),
  );
  const requestId = await operations.start({ userId: "user-1", text: "guarda o resumo do zap" }, actor);
  await drain();

  const view = await operations.view(requestId, actor);
  expect(view).toMatchObject({ status: "completed", message: "Resumo guardado." });
  expect(view.entities.some((entity) => entity.kind === "artifact" && entity.artifactType === "whatsapp_summary")).toBe(true);
});

test("create_scheduled_task cria a tarefa agendada, pergunta o que falta e mostra a tarefa na previa", async () => {
  provider.script(
    callTool("create_scheduled_task", { name: "Resumo de e-mails", instruction: "Resuma meus e-mails.", mode: "repeat", frequency: "daily" }),
    callTool("create_scheduled_task", { name: "Resumo de e-mails", instruction: "Resuma meus e-mails.", mode: "repeat", frequency: "daily", time: "07:00" }),
    say("Agendei para as 7h."),
  );
  const requestId = await operations.start({ userId: "user-1", text: "todo dia, resuma meus e-mails" }, actor);
  await drain();

  expect(provider.requests[1]?.messages.join("\n")).toContain("Pergunte à pessoa");
  const view = await operations.view(requestId, actor);
  expect(view).toMatchObject({ status: "completed", message: "Agendei para as 7h." });
  expect((await rows("SELECT name FROM tasks WHERE kind = 'cron'")).map((row) => row.name)).toEqual(["Resumo de e-mails"]);
  expect(view.entities.map((entity) => [entity.kind, entity.name, entity.operation])).toEqual([["task", "Resumo de e-mails", "create"]]);
});

test("as ferramentas da conversa agem sobre esta conversa: projeto e revisao", async () => {
  provider.script(
    callTool("set_conversation_project", { project: "Projeto Que Nao Existe" }),
    callTool("send_conversation_to_review", {}),
    say("Feito."),
  );
  const requestId = await operations.start({ userId: "user-1", text: "põe no projeto X e manda para revisão" }, actor);
  await drain();

  const seen = provider.requests.at(-1)?.messages.join("\n") ?? "";
  expect(seen).toContain("Não encontrei o projeto");
  expect(seen).toContain("para revisão");
  expect(await operations.view(requestId, actor)).toMatchObject({ status: "completed", message: "Feito." });
});

test("o rastro do turno mostra cada ferramenta que o geral usou, com o rotulo e o resultado, e o fim", async () => {
  provider.script(
    callTool("list_projects", {}),
    callTool("query_entities", { sql: "DELETE FROM tasks" }),
    say("Vi os projetos."),
  );
  const requestId = await operations.start({ userId: "user-1", text: "quais são meus projetos?" }, actor);
  await drain();

  const view = await operations.view(requestId, actor);
  const tools = (view.trace?.entries ?? []).filter((entry) => entry.kind === "tool");
  expect(tools.map((entry) => [entry.source, entry.label, entry.status])).toEqual([
    ["list_projects", "Listou os projetos", "done"],
    ["query_entities", "Consultou a agenda", "failed"],
  ]);
  expect(view.trace?.entries.at(-1)).toMatchObject({ kind: "answer", status: "done" });
  expect(view.trace).toMatchObject({ route: "steps", status: "done" });
});

test("um link do YouTube vira o pedido de transcricao pelo apply_changes, nao uma nota com o link", async () => {
  const note = { name: "Vídeo", content: "Ver depois: https://youtu.be/dQw4w9WgXcQ", taskIndex: null, taskId: null };
  provider.script(callTool("apply_changes", changes({ artifacts: [note] })), say("Pedi a transcrição."));
  const requestId = await operations.start({ userId: "user-1", text: "guarda esse vídeo https://youtu.be/dQw4w9WgXcQ" }, actor);
  await drain();

  expect(transcriptions).toEqual([["https://www.youtube.com/watch?v=dQw4w9WgXcQ", "user-1"]]);
  expect(await operations.view(requestId, actor)).toMatchObject({
    status: "completed", agent: "geral", message: "Pedi a transcrição.", entities: [{ kind: "artifact", operation: "create" }],
  });
  // So o artefato do pedido de transcricao: nenhuma nota com o link.
  expect((await rows("SELECT name FROM artifacts WHERE type = 'text'")).map((row) => row.name)).toEqual(["Vídeo do YouTube"]);
});

test("cancelar o pedido aborta o agente que esta no meio de uma ferramenta e nada mais e gravado", async () => {
  let release: () => void = () => {};
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  readersGate = blocked;
  provider.script(callTool("list_projects", {}), callTool("apply_changes", changes({ tasks: [newTask("Nunca", 9)] })), say("Pronto."));
  const requestId = await operations.start({ userId: "user-1", text: "faça algo demorado" }, actor);
  const running = drain();
  // O agente esta parado dentro da ferramenta: cancelar aborta o passo.
  await waitFor(() => listProjectsCalls > 0);
  await operations.cancel(requestId, actor);
  release();
  await running;
  await drain();

  expect(await operations.view(requestId, actor)).toMatchObject({ status: "interrupted" });
  expect((await rows("SELECT name FROM tasks WHERE name = 'Nunca'")).length).toBe(0);
  expect(provider.requests).toHaveLength(1);
});

test("com a janela do modelo cheia o pi resume o comeco da conversa, o rastro mostra o resumo e o turno seguinte segue", async () => {
  provider.script(say("Aquecendo."));
  await operations.start({ userId: "user-1", text: "oi" }, actor);
  await drain();
  provider.setContextWindow(2000);
  compaction = { reserveTokens: 500, keepRecentTokens: 300 };

  // A resposta longa estoura a janela: o pi gasta uma ida ao modelo para resumir.
  const long = "palavra ".repeat(4000);
  provider.script(say(long), say("Resumo do que houve."));
  const first = await operations.start({ userId: "user-1", text: long }, actor);
  await drain();
  const view = await operations.view(first, actor);
  expect(view).toMatchObject({ status: "completed", agent: "geral" });
  expect((view.trace?.entries ?? []).filter((entry) => entry.kind === "tool").map((entry) => [entry.source, entry.label])).toEqual([
    ["compaction", "Resumiu o histórico"],
  ]);

  provider.script(say("Seguindo daqui."));
  const second = await operations.start({ userId: "user-1", text: "continua", sessionId: first }, actor);
  await drain();
  expect(await operations.view(second, actor)).toMatchObject({ status: "completed", message: "Seguindo daqui." });
  // O modelo ainda ve o que veio antes, agora como o resumo.
  expect(provider.requests[0]?.messages.join("\n")).toContain("Resumo do que houve.");
});

// O modo modelo (`/modelo`, `/claude`, `/openai`, `/openrouter`): o agente geral no provedor, no modelo e no esforco da conversa.
for (const providerName of ["anthropic", "openai", "openrouter"] as const) {
  test(`modo modelo com ${providerName}: o agente geral roda com a escolha da conversa, como passo, e o provedor e o esforco chegam ao pi`, async () => {
    provider.script(say("Respondi pelo modelo."));

    const turn = await operations.startModel(
      { userId: "user-1", text: "oi, modelo", clientMessageId: `m-${providerName}`, model: { provider: providerName, model: SCRIPTED_MODEL, effort: "high" } },
      actor,
    );
    await drain();

    expect(await operations.view(turn.id, actor)).toMatchObject({
      status: "completed", route: "steps", agent: "geral", message: "Respondi pelo modelo.",
      model: { provider: providerName, model: SCRIPTED_MODEL, effort: "high" },
    });
    expect(provider.requests.map((request) => [request.provider, request.model, request.reasoning])).toEqual([[providerName, SCRIPTED_MODEL, "high"]]);
    expect(jevAsked).toBe(0);
    // As ferramentas sao as do perfil geral: o modo modelo nao tem um conjunto proprio.
    expect([...(provider.requests[0]?.tools ?? [])].sort()).toEqual(GERAL_TOOLS);
  });
}

test("modo modelo: a escolha do primeiro turno vale para a conversa, o historico e um so e o agente geral grava e mostra a previa", async () => {
  provider.script(say("Primeira."));
  const first = await operations.startModel(
    { userId: "user-1", text: "oi", clientMessageId: "m1", model: { provider: "anthropic", model: SCRIPTED_MODEL, effort: "low" } },
    actor,
  );
  await drain();
  provider.script(callTool("apply_changes", changes({ tasks: [newTask("Reunião", 15)] })), say("Registrei."));
  // O segundo turno traz outra escolha; vale a do primeiro (a conversa fixa o modelo).
  const second = await operations.startModel(
    { userId: "user-1", text: "reunião às 15h", sessionId: first.id, clientMessageId: "m2", model: { provider: "openai", model: SCRIPTED_MODEL, effort: "max" } },
    actor,
  );
  await drain();

  expect(second.id).toBe(first.id);
  const view = await operations.view(first.id, actor);
  expect(view).toMatchObject({ status: "completed", agent: "geral", message: "Registrei." });
  expect(view.entities.map((entity) => [entity.kind, entity.name, entity.operation])).toEqual([["task", "Reunião", "create"]]);
  // O roteiro do segundo turno recomecou a lista: as duas idas dele usam a escolha do primeiro turno.
  expect(provider.requests.map((request) => [request.provider, request.reasoning])).toEqual([["anthropic", "low"], ["anthropic", "low"]]);
  expect(provider.requests[0]?.messages.join("\n")).toContain("Primeira.");
});

test("o JEV config vai ao modo modelo: o agente geral com a escolha padrao do ambiente", async () => {
  jev = () => dispatchAnswers("config");
  provider.script(say("Configurado."));

  const requestId = await operations.start({ userId: "user-1", text: "troca o modelo padrão" }, actor);
  await drain();

  expect(await operations.view(requestId, actor)).toMatchObject({
    status: "completed", route: "steps", agent: "geral", message: "Configurado.",
    model: { provider: "openai", model: SCRIPTED_MODEL, effort: "medium" },
  });
  expect(provider.requests.map((request) => [request.provider, request.model, request.reasoning])).toEqual([["openai", SCRIPTED_MODEL, "medium"]]);
});

test("modo modelo sem a chave do provedor: o turno falha com o aviso e nem chama o modelo", async () => {
  keys = { openrouter: "test-key" };
  const turn = await operations.startModel(
    { userId: "user-1", text: "oi", clientMessageId: "m3", model: { provider: "anthropic", model: SCRIPTED_MODEL, effort: "low" } },
    actor,
  );
  await drain();

  const view = await operations.view(turn.id, actor);
  expect(view.status).toBe("failed");
  expect(view.steps.map((step) => [step.agent, step.status, step.errorCode])).toEqual([["geral", "failed", "unavailable"]]);
  expect(provider.requests).toHaveLength(0);
});
