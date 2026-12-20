import { AgentWorker, type ResolvedModel } from "@repo/agents";
import { AgentsStore } from "@repo/agents/store";
import { createFauxModel, openTempAgentsDatabase, systemSeenBy, type TempAgentsDatabase } from "@repo/agents/testing";
import { AgentWorkspace, Artifact } from "@repo/domain";
import {
  SqliteArtifactRepository,
  SqliteEntityBatchWriter,
  SqliteProjectQuery,
  SqliteRecurrenceRepository,
  SqliteTaskCardQuery,
  SqliteTaskRepository,
  SqliteTranscriptionRequestPlanner,
  SqliteWorkoutCatalog,
} from "@repo/domain/persistence";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { createChatTurnHandler } from "../chat-turn";
import { createTranscriptionRunsPort } from "../../reported-runs/transcription/transcription-runs-port";
import { createQueryDestination } from "../destinations/query";
import { createWriteDestination } from "../destinations/write";
import { type BonsaiCompletion, localInstant, resolveDay, RoutingUnavailableError } from "@repo/routing";

/**
 * O caminho rapido do Bonsai (ADR 0056) nos destinos `write` e `query`, pelo laco de verdade do worker, sobre `agents.db` e
 * `app.db` de verdade. O Bonsai e de mentira (devolve a linha dada); o modelo roteirizado do pi so responde quando o comando
 * nao cabe (`outro`, um projeto que nao existe, o Bonsai fora do ar) e o destino volta ao agente de antes.
 */
let app: SqliteTestContext;
let workspace: AgentWorkspace;
let temp: TempAgentsDatabase;
let store: AgentsStore;
let faux: Awaited<ReturnType<typeof createFauxModel>>;
const workers: AgentWorker[] = [];

const USER = "user-a";
const PROJECT = "PA00000000000000000000001";

beforeAll(async () => {
  app = await createSqliteTestContext();
}, 60_000);
afterAll(async () => {
  await app?.stop();
});
beforeEach(async () => {
  await app.reset();
  app.database.handle.exec(`INSERT INTO projects (id, user_id, name, personal, glyph) VALUES ('${PROJECT}', '${USER}', 'diario', 1, 'wave');`);
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database, { cancelPollMs: 20 });
  const artifacts = new SqliteArtifactRepository(app.db);
  const taskCards = new SqliteTaskCardQuery(app.db);
  const recurrences = new SqliteRecurrenceRepository(app.db);
  workspace = new AgentWorkspace({
    tasks: new SqliteTaskRepository(app.db),
    artifacts,
    taskCards,
    projects: new SqliteProjectQuery(app.db),
    recurrences,
    workouts: new SqliteWorkoutCatalog(app.db),
    transcriptions: new SqliteTranscriptionRequestPlanner({ runs: createTranscriptionRunsPort(store), taskCards, artifacts, recurrences }),
    batchWriter: new SqliteEntityBatchWriter(app.db),
  });
  faux = await createFauxModel();
  line = "outro";
  calls.length = 0;
});
afterEach(async () => {
  for (const worker of workers.splice(0)) await worker.shutdown();
  temp.cleanup();
});

let line: string | Error = "outro";
const calls: string[] = [];
const bonsai: BonsaiCompletion = async (request) => {
  calls.push(request.user);
  if (line instanceof Error) throw line;
  return { text: line, model: "bonsai-teste" };
};

async function startWorker(destination: "write" | "query" = "write") {
  const resolveModel = async (): Promise<ResolvedModel> => ({ model: faux.model, streamFn: faux.streamFn });
  const handler = createChatTurnHandler({
    workspace,
    appDatabase: app.database,
    agent: { provider: "faux", model: "faux", resolveModel },
    destinations: [createWriteDestination({ bonsai }), createQueryDestination({ bonsai })],
    resolveDestination: () => destination,
  });
  const worker = new AgentWorker({ store, handlers: { "chat-turn": handler }, heartbeatMs: 0 });
  workers.push(worker);
  await worker.tick();
  return worker;
}

async function runTurn(text: string, destination: "write" | "query" = "write") {
  const { run } = await store.enqueueRun({ userId: USER, kind: "chat-turn", payload: { text, route: "steps" } });
  const worker = await startWorker(destination);
  await worker.idle();
  const done = await store.runs.get(run.id);
  if (!done) throw new Error("run sumiu");
  return done;
}

const tasks = (columns: string) => app.query<Record<string, unknown>>(`SELECT ${columns} FROM tasks ORDER BY name`);
const updates = async (runId: string, type: string) => (await store.log.read(runId)).filter((entry) => entry.type === type).map((entry) => entry.payload);

describe("escrita rapida", () => {
  test("criar com dia e hora: uma tarefa de referencia na agenda, sem modelo, no passo entity, com entity.touched", async () => {
    line = "criar | Dentista | amanha | 09:00 | -";
    const run = await runTurn("amanhã tenho dentista às 9h");

    expect(run.status).toBe("succeeded");
    const [task] = (await tasks("name, status, started_at, created_by_run_id")).rows;
    const expected = localInstant(resolveDay("amanha", run.createdAt), "09:00");
    expect(task).toMatchObject({ name: "Dentista", status: null, created_by_run_id: run.id });
    expect(new Date(String(task?.started_at)).toISOString()).toBe(expected);
    expect((run.result as { text: string }).text).toMatch(/^Pronto: criei "Dentista" para .*09:00\.$/);
    expect(await updates(run.id, "step.finished")).toEqual([expect.objectContaining({ id: "entity", status: "completed" })]);
    expect(await updates(run.id, "entity.touched")).toEqual([expect.objectContaining({ kind: "task", operation: "create" })]);
    // O Bonsai viu o agora e o pedido entre marcas.
    expect(calls[0]).toMatch(/^Agora: .*\n[\s\S]*<pedido>\namanhã tenho dentista às 9h\n<\/pedido>$/);
  });

  test("criar sem hora e algo a fazer (todo), sem horario", async () => {
    line = "criar | Comprar ração | - | - | -";
    await runTurn("cria uma tarefa de comprar ração");
    expect((await tasks("name, status, started_at")).rows).toEqual([{ name: "Comprar ração", status: "todo", started_at: null }]);
  });

  test("concluir uma tarefa da lista numerada: a tarefa com status fica done", async () => {
    app.database.handle.exec(`INSERT INTO tasks (id, project_id, user_id, kind, status, name, started_at) VALUES ('AT00000000000000000000001', '${PROJECT}', '${USER}', 'common', 'todo', 'Pagar o aluguel', NULL);`);
    line = "concluir | #1";
    const run = await runTurn("já paguei o aluguel");

    expect(run.status).toBe("succeeded");
    expect((await tasks("name, status")).rows).toEqual([{ name: "Pagar o aluguel", status: "done" }]);
    expect(calls[0]).toContain("#1 Pagar o aluguel (em aberto)");
    expect(run.result).toEqual({ text: 'Pronto: marquei "Pagar o aluguel" como feita.' });
  });

  test("outro: volta ao agente de escrita de antes, que grava pelo modelo", async () => {
    line = "outro";
    faux.faux.setResponses([
      faux.ai.fauxAssistantMessage([faux.ai.fauxToolCall("apply_changes", { notes: [{ name: "Lista", content: "ovos" }] } as never, { id: "c1" })], { stopReason: "toolUse" }),
      faux.ai.fauxAssistantMessage("Acrescentei."),
    ]);
    const run = await runTurn("acrescenta ovos na lista de compras");

    expect(run.status).toBe("succeeded");
    expect(run.result).toEqual({ text: "Acrescentei." });
    // Um passo so: o do agente de escrita (o rapido nao abriu o dele).
    expect((await updates(run.id, "step.started")).length).toBe(1);
  });

  test("mover para um projeto que nao existe nao cria projeto: volta ao agente de escrita", async () => {
    app.database.handle.exec(`INSERT INTO tasks (id, project_id, user_id, kind, status, name, started_at) VALUES ('AT00000000000000000000001', '${PROJECT}', '${USER}', 'common', 'todo', 'Ensaio', NULL);`);
    line = "mover | #1 | sexta";
    faux.faux.setResponses([faux.ai.fauxAssistantMessage([faux.ai.fauxToolCall("apply_changes", { taskEdits: [{ id: "AT00000000000000000000001", name: "Ensaio" }] } as never, { id: "c1" })], { stopReason: "toolUse" }), faux.ai.fauxAssistantMessage("Ok.")]);
    const run = await runTurn("passa o ensaio para sexta");

    expect(run.result).toEqual({ text: "Ok." });
    expect((await app.query("SELECT name FROM projects")).rows).toEqual([{ name: "diario" }]);
  });

  test("Bonsai fora do ar: volta ao agente de escrita", async () => {
    line = new RoutingUnavailableError("provider");
    faux.faux.setResponses([faux.ai.fauxAssistantMessage([faux.ai.fauxToolCall("apply_changes", { tasks: [{ name: "X" }] } as never, { id: "c1" })], { stopReason: "toolUse" }), faux.ai.fauxAssistantMessage("Feito.")]);
    const run = await runTurn("cria X");
    expect(run.result).toEqual({ text: "Feito." });
  });
});

describe("consulta rapida", () => {
  test("agenda de um dia: o SELECT pronto roda no sandbox do usuario, o passo query fecha com as linhas e a resposta sai delas", async () => {
    line = "agenda | hoje";
    const { run: queued } = await store.enqueueRun({ userId: USER, kind: "chat-turn", payload: { text: "o que tenho hoje?", route: "steps" } });
    const at = localInstant(resolveDay("hoje", queued.createdAt), "15:00");
    app.database.handle.exec(`
      INSERT INTO tasks (id, project_id, user_id, kind, status, name, started_at) VALUES ('AT00000000000000000000001', '${PROJECT}', '${USER}', 'common', NULL, 'Reunião com a Ana', '${at}');
      INSERT INTO tasks (id, project_id, user_id, kind, status, name, started_at) VALUES ('BT00000000000000000000001', '${PROJECT}', 'user-b', 'common', NULL, 'Do outro usuario', '${at}');
    `);
    const worker = await startWorker("query");
    await worker.idle();
    const run = await store.runs.get(queued.id);

    expect(run?.status).toBe("succeeded");
    const [finished] = await updates(queued.id, "step.finished");
    expect(finished).toMatchObject({ id: "query", status: "completed", result: { rows: [["Reunião com a Ana", null, expect.any(String), null, null, "diario"]] } });
    expect(run?.result).toEqual({ text: "1 item na agenda:\n- Reunião com a Ana (15:00)" });
  });

  test("buscar: escapa aspas e curingas do texto", async () => {
    line = "buscar | 100% d'agua";
    const run = await runTurn("tomei 100% d'agua?", "query");
    expect(run.status).toBe("succeeded");
    expect(run.result).toEqual({ text: "Não achei nenhuma tarefa com esse nome." });
  });

  test("outro: volta ao agente de consulta de antes", async () => {
    line = "outro";
    faux.faux.setResponses([
      faux.ai.fauxAssistantMessage([faux.ai.fauxToolCall("query_sql", { sql: "SELECT count(*) AS n FROM tasks" } as never, { id: "q1" })], { stopReason: "toolUse" }),
      faux.ai.fauxAssistantMessage("Nenhuma."),
    ]);
    const run = await runTurn("quantas tarefas eu criei em março de 2025?", "query");
    expect(run.result).toEqual({ text: "Nenhuma." });
  });
});
