import { CONTENT_RULE, frameContent } from "@repo/runtime/content-frame";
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
import { localInstant, resolveDay, type SchemaCompletion } from "@repo/routing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { createFreeSchemaModel } from "../../free-model/free-model";
import { fakeContentModel } from "../../injection-guard/testing";
import { fixedModels } from "../../model-choice/testing";
import { createTranscriptionRunsPort } from "../../reported-runs/transcription/transcription-runs-port";
import { createChatTurnHandler } from "../chat-turn";
import { queryDestination } from "../destinations/query";
import { writeDestination } from "../destinations/write";
import { commandResponse } from "./db-scenario";
import type { FakeCommand } from "./eval-cases";

/**
 * O caminho rapido (spec #432) nos destinos `write` e `query`, pelo laco de verdade do worker, sobre `agents.db` e `app.db`
 * de verdade. O modelo barato e de mentira (a porta de verdade sobre uma resposta dada); o modelo roteirizado do pi so
 * responde quando o comando nao cabe (`outro`, um campo que nao confere, a porta sem resposta) e o destino volta ao agente
 * de antes.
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
  store = new AgentsStore(temp.database, { cancelPollMs: 20, retryDelayMs: () => 0 });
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
    transcriptions: new SqliteTranscriptionRequestPlanner({ runs: createTranscriptionRunsPort(store, async () => ({ credential: "own" })), taskCards, artifacts, recurrences }),
    batchWriter: new SqliteEntityBatchWriter(app.db),
  });
  faux = await createFauxModel();
  reply = OTHER_WRITE;
  calls.length = 0;
  systems.length = 0;
});
afterEach(async () => {
  for (const worker of workers.splice(0)) await worker.shutdown();
  temp.cleanup();
});

/** O que o modelo de mentira responde nas proximas chamadas: um comando, ou uma falha do servico. */
let reply: FakeCommand | Response;
const calls: string[] = [];
const systems: string[] = [];
const freeSchema: SchemaCompletion = createFreeSchemaModel({
  apiKey: "chave-de-teste",
  fetch: async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    systems.push(body.messages[0].content);
    calls.push(body.messages[1].content);
    return reply instanceof Response ? reply.clone() : commandResponse(body, reply);
  },
});
const OTHER_WRITE = { op: "outro" };

async function startWorker(destination: "write" | "query" = "write", port: SchemaCompletion = freeSchema, provider = "faux") {
  const resolveModel = async (): Promise<ResolvedModel> => ({ model: faux.model, streamFn: faux.streamFn });
  const handler = createChatTurnHandler({
    workspace,
    appDatabase: app.database,
    models: fixedModels({ provider, model: "faux", resolveModel }),
    destinations: [writeDestination, queryDestination],
    resolveDestination: () => destination,
    freeSchema: port,
    freeModel: fakeContentModel(),
  });
  const worker = new AgentWorker({ store, handlers: { "chat-turn": handler }, heartbeatMs: 0 });
  workers.push(worker);
  await worker.tick();
  return worker;
}

async function runTurn(text: string, destination: "write" | "query" = "write", port: SchemaCompletion = freeSchema, provider = "faux") {
  const { run } = await store.enqueueRun({ userId: USER, kind: "chat-turn", payload: { text, route: "steps" } });
  const worker = await startWorker(destination, port, provider);
  await worker.idle();
  const done = await store.runs.get(run.id);
  if (!done) throw new Error("run sumiu");
  return done;
}

const tasks = (columns: string) => app.query<Record<string, unknown>>(`SELECT ${columns} FROM tasks ORDER BY name`);
const updates = async (runId: string, type: string) => (await store.log.read(runId)).filter((entry) => entry.type === type).map((entry) => entry.payload);

describe("escrita rapida", () => {
  test("criar com dia e hora: uma tarefa de referencia na agenda, sem modelo, no passo entity, com entity.touched", async () => {
    reply = { op: "criar", nome: "Dentista", dia: "amanha", hora: "09:00" };
    const run = await runTurn("amanhã tenho dentista às 9h");

    expect(run.status).toBe("succeeded");
    const [task] = (await tasks("name, status, started_at, created_by_run_id")).rows;
    const expected = localInstant(resolveDay("amanha", run.createdAt), "09:00");
    expect(task).toMatchObject({ name: "Dentista", status: null, created_by_run_id: run.id });
    expect(new Date(String(task?.started_at)).toISOString()).toBe(expected);
    expect((run.result as { text: string }).text).toMatch(/^Pronto: criei "Dentista" para .*09:00\.$/);
    expect(await updates(run.id, "step.finished")).toEqual([expect.objectContaining({ id: "entity", status: "completed" })]);
    expect(await updates(run.id, "entity.touched")).toEqual([expect.objectContaining({ kind: "task", operation: "create" })]);
    // O modelo viu o agora e o pedido entre marcas.
    expect(calls[0]).toMatch(/^Agora: .*\n[\s\S]*<pedido>\namanhã tenho dentista às 9h\n<\/pedido>$/);
  });

  test("criar sem hora e algo a fazer (todo), sem horario", async () => {
    reply = { op: "criar", nome: "Comprar ração" };
    await runTurn("cria uma tarefa de comprar ração");
    expect((await tasks("name, status, started_at")).rows).toEqual([{ name: "Comprar ração", status: "todo", started_at: null }]);
  });

  test("concluir uma tarefa da lista numerada: a tarefa com status fica done", async () => {
    app.database.handle.exec(`INSERT INTO tasks (id, project_id, user_id, kind, status, name, started_at) VALUES ('AT00000000000000000000001', '${PROJECT}', '${USER}', 'common', 'todo', 'Pagar o aluguel', NULL);`);
    reply = { op: "concluir", task: "Pagar o aluguel" };
    const run = await runTurn("já paguei o aluguel");

    expect(run.status).toBe("succeeded");
    expect((await tasks("name, status")).rows).toEqual([{ name: "Pagar o aluguel", status: "done" }]);
    // Os nomes das tarefas sao conteudo guardado no app: vao emoldurados, e o sistema leva a regra.
    expect(calls[0]).toContain(`Tarefas da lista:\n${frameContent("registros do app", "#1 Pagar o aluguel (em aberto)")}`);
    expect(systems[0]).toContain(CONTENT_RULE);
    expect(run.result).toEqual({ text: 'Pronto: marquei "Pagar o aluguel" como feita.' });
  });

  test("outro: volta ao agente de escrita de antes, que grava pelo modelo", async () => {
    reply = OTHER_WRITE;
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
    reply = { op: "mover", task: "Ensaio", projeto: "sexta" };
    faux.faux.setResponses([faux.ai.fauxAssistantMessage([faux.ai.fauxToolCall("apply_changes", { taskEdits: [{ id: "AT00000000000000000000001", name: "Ensaio" }] } as never, { id: "c1" })], { stopReason: "toolUse" }), faux.ai.fauxAssistantMessage("Ok.")]);
    const run = await runTurn("passa o ensaio para sexta");

    expect(run.result).toEqual({ text: "Ok." });
    expect((await app.query("SELECT name FROM projects")).rows).toEqual([{ name: "diario" }]);
  });

  const agentWrites = (name: string) => [
    faux.ai.fauxAssistantMessage([faux.ai.fauxToolCall("apply_changes", { tasks: [{ name }] } as never, { id: "c1" })], { stopReason: "toolUse" }),
    faux.ai.fauxAssistantMessage("Feito."),
  ];

  test.each<[string, () => FakeCommand | Response]>([
    ["o servico fora do ar", () => new Response("x", { status: 503 })],
    ["sem provedor que atenda as condicoes", () => new Response("{}", { status: 404 })],
    ["campo a mais", () => ({ op: "criar", nome: "Rapido", porque: "x" })],
    ["data que nao existe", () => ({ op: "criar", nome: "Rapido", dia: "2026-02-30" })],
    ["hora que o pedido nao diz", () => ({ op: "criar", nome: "Rapido", hora: "18:48" })],
    ["dia que o pedido nao diz", () => ({ op: "criar", nome: "Rapido", dia: "sexta" })],
    ["projeto que existe mas o pedido nao diz", () => ({ op: "criar", nome: "Rapido", projeto: "diario" })],
  ])("%s: volta ao agente de escrita, que grava sozinho", async (_name, answer) => {
    reply = answer();
    faux.faux.setResponses(agentWrites("Do agente"));
    const run = await runTurn("cria X");

    expect(run.result).toEqual({ text: "Feito." });
    expect((await tasks("name")).rows).toEqual([{ name: "Do agente" }]);
    expect((await updates(run.id, "step.started")).length).toBe(1);
  });

  test("sem a chave: nenhuma chamada sai e o pedido segue o agente de escrita", async () => {
    let sent = 0;
    faux.faux.setResponses(agentWrites("Do agente"));
    const run = await runTurn("cria X", "write", createFreeSchemaModel({ fetch: async () => { sent += 1; return new Response("{}"); } }));

    expect(run.result).toEqual({ text: "Feito." });
    expect(sent).toBe(0);
  });

  test("concluir um compromisso que ainda nao comecou: o dominio recusaria, entao o pedido segue o agente de escrita", async () => {
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString();
    app.database.handle.exec(`INSERT INTO tasks (id, project_id, user_id, kind, status, name, started_at) VALUES ('AT00000000000000000000001', '${PROJECT}', '${USER}', 'common', NULL, 'Treino', '${tomorrow}');`);
    reply = { op: "concluir", task: "Treino" };
    faux.faux.setResponses(agentWrites("Do agente"));
    const run = await runTurn("já fiz o treino");

    expect(run.status).toBe("succeeded");
    expect(run.result).toEqual({ text: "Feito." });
    expect((await tasks("name")).rows).toEqual([{ name: "Do agente" }, { name: "Treino" }]);
  });

  test("remarcar para depois do prazo que ficaria: o dominio recusaria, entao o pedido segue o agente de escrita", async () => {
    const deadline = new Date().toISOString();
    app.database.handle.exec(`INSERT INTO tasks (id, project_id, user_id, kind, status, name, estimated_finish_at) VALUES ('AT00000000000000000000001', '${PROJECT}', '${USER}', 'common', 'todo', 'Relatorio', '${deadline}');`);
    reply = { op: "horario", task: "Relatorio", dia: "amanha", hora: "15:00" };
    faux.faux.setResponses(agentWrites("Do agente"));
    const run = await runTurn("remarca o relatorio para amanhã às 15h");

    expect(run.status).toBe("succeeded");
    expect(run.result).toEqual({ text: "Feito." });
    expect((await tasks("name, started_at")).rows).toEqual([expect.objectContaining({ name: "Do agente" }), { name: "Relatorio", started_at: null }]);
  });

  test("uma pergunta nao conclui a tarefa, mesmo quando o modelo manda concluir", async () => {
    app.database.handle.exec(`INSERT INTO tasks (id, project_id, user_id, kind, status, name, started_at) VALUES ('AT00000000000000000000001', '${PROJECT}', '${USER}', 'common', 'todo', 'Pagar o aluguel', NULL);`);
    reply = { op: "concluir", task: "Pagar o aluguel" };
    faux.faux.setResponses([faux.ai.fauxAssistantMessage([faux.ai.fauxToolCall("apply_changes", { notes: [{ name: "N", content: "x" }] } as never, { id: "c1" })], { stopReason: "toolUse" }), faux.ai.fauxAssistantMessage("Ainda nao.")]);
    const run = await runTurn("eu já paguei o aluguel?");

    expect(run.result).toEqual({ text: "Ainda nao." });
    expect((await tasks("name, status")).rows).toEqual([{ name: "Pagar o aluguel", status: "todo" }]);
  });
});

describe("execucao repetida", () => {
  /** Roda o worker ate a execucao, que tem nova tentativa sem espera, terminar bem. */
  async function finish(worker: AgentWorker, runId: string) {
    await expect.poll(async () => {
      await worker.tick();
      await worker.idle();
      return (await store.runs.get(runId))?.status;
    }, { timeout: 10_000 }).toBe("succeeded");
  }

  /** Roda a execucao ate o caminho rapido gravar e morrer antes de responder; depois roda de novo, com outra resposta do modelo. */
  async function crashAfterWriteThenRetry(text: string, first: FakeCommand, second: FakeCommand | Response) {
    reply = first;
    const { run: queued } = await store.enqueueRun({ userId: USER, kind: "chat-turn", payload: { text, route: "steps" } });
    // A queda: a gravacao entra no app.db e o registro do que ela tocou (o passo seguinte, no agents.db) falha.
    const append = store.log.append.bind(store.log);
    let crashed = false;
    store.log.append = (async (...args: Parameters<typeof append>) => {
      if (!crashed && args[1].some((entry) => entry.type === "entity.touched")) {
        crashed = true;
        throw new Error("queda");
      }
      return append(...args);
    }) as typeof append;
    const worker = await startWorker("write");
    await worker.idle();
    expect(crashed).toBe(true);
    reply = second;
    await finish(worker, queued.id);
    return queued.id;
  }

  test("nao pergunta de novo nem grava de novo: a mesma escrita e a mesma resposta", async () => {
    const runId = await crashAfterWriteThenRetry("cria uma tarefa de comprar ração", { op: "criar", nome: "Comprar ração" }, OTHER_WRITE);

    expect((await tasks("name")).rows).toEqual([{ name: "Comprar ração" }]);
    expect((await store.runs.get(runId))?.result).toEqual({ text: 'Pronto: criei "Comprar ração".' });
    expect(calls).toHaveLength(1);
    expect(await updates(runId, "entity.touched")).toHaveLength(1);
  });

  test("uma nota nao vira duas, mesmo que o modelo respondesse outra coisa", async () => {
    await crashAfterWriteThenRetry("anota: comprar tinta", { op: "anotar", texto: "comprar tinta" }, { op: "criar", nome: "Comprar tinta" });

    expect((await app.query("SELECT name FROM artifacts WHERE type = 'text'")).rows).toEqual([{ name: "comprar tinta" }]);
    expect((await tasks("name")).rows).toEqual([]);
  });

  test("o que o caminho rapido deixou para o agente continua com ele na nova tentativa", async () => {
    reply = OTHER_WRITE;
    const { run: queued } = await store.enqueueRun({ userId: USER, kind: "chat-turn", payload: { text: "cria X", route: "steps" } });
    // O agente falha na primeira tentativa, sem gravar; na segunda, o modelo barato ja responderia um comando.
    faux.faux.setResponses([() => { throw new Error("queda"); }]);
    const worker = await startWorker("write");
    await worker.idle();
    reply = { op: "criar", nome: "Do rapido" };
    faux.faux.setResponses([faux.ai.fauxAssistantMessage([faux.ai.fauxToolCall("apply_changes", { tasks: [{ name: "Do agente" }] } as never, { id: "c1" })], { stopReason: "toolUse" }), faux.ai.fauxAssistantMessage("Feito.")]);
    await finish(worker, queued.id);

    expect((await tasks("name")).rows).toEqual([{ name: "Do agente" }]);
    expect(calls).toHaveLength(1);
  });
});

describe("consulta rapida", () => {
  test("agenda de um dia: o SELECT pronto roda no sandbox do usuario, o passo query fecha com as linhas e a resposta sai delas", async () => {
    reply = { consulta: "agenda", dia: "hoje" };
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
    reply = { consulta: "buscar", texto: "100% d'agua" };
    const run = await runTurn("tomei 100% d'agua?", "query");
    expect(run.status).toBe("succeeded");
    expect(run.result).toEqual({ text: "Não achei nenhuma tarefa com esse nome." });
  });

  test("outro: volta ao agente de consulta de antes", async () => {
    reply = { consulta: "outro" };
    faux.faux.setResponses([
      faux.ai.fauxAssistantMessage([faux.ai.fauxToolCall("query_sql", { sql: "SELECT count(*) AS n FROM tasks" } as never, { id: "q1" })], { stopReason: "toolUse" }),
      faux.ai.fauxAssistantMessage("Nenhuma."),
    ]);
    const run = await runTurn("quantas tarefas eu criei em março de 2025?", "query");
    expect(run.result).toEqual({ text: "Nenhuma." });
  });
});

describe("com um modelo do computador da pessoa (ADR 0107)", () => {
  const COMPUTER = "machine-00000000-0000-4000-8000-000000000001";

  test("a escrita nao passa pelo modelo barato: quem grava e o modelo escolhido", async () => {
    reply = { op: "criar", nome: "Da nuvem" };
    faux.faux.setResponses([
      faux.ai.fauxAssistantMessage([faux.ai.fauxToolCall("apply_changes", { tasks: [{ name: "Caminhada", status: "todo" }] } as never, { id: "c1" })], { stopReason: "toolUse" }),
      faux.ai.fauxAssistantMessage("Criei a caminhada."),
    ]);
    const run = await runTurn("crie uma caminhada amanhã", "write", freeSchema, COMPUTER);

    expect(run.result).toEqual({ text: "Criei a caminhada." });
    expect((await tasks("name")).rows).toEqual([{ name: "Caminhada" }]);
    expect(calls).toEqual([]);
  });

  test("a consulta nao passa pelo modelo barato: quem responde e o modelo escolhido", async () => {
    faux.faux.setResponses([faux.ai.fauxAssistantMessage("Amanhã está livre.")]);
    const run = await runTurn("o que tenho amanhã?", "query", freeSchema, COMPUTER);

    expect(run.result).toEqual({ text: "Amanhã está livre." });
    expect(calls).toEqual([]);
  });
});
