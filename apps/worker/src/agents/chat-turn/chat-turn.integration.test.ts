import { AgentWorker } from "@repo/agents";
import { AgentsStore } from "@repo/agents/store";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "@repo/agents/testing";
import { AgentWorkspace } from "@repo/domain";
import { SqliteArtifactRepository, SqliteEntityBatchWriter, SqliteProjectQuery, SqliteTaskCardQuery, SqliteTaskRepository } from "@repo/domain/persistence";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { createChatTurnHandler, type ChatTurnHandlerOptions } from "./chat-turn";
import type { Destination } from "./destination";
import { echoDestination, resolveEcho } from "./testing";

/**
 * O handler do `chat-turn` rodado pelo laco de verdade do worker (`AgentWorker`) sobre `agents.db` e `app.db`: valida o
 * payload, escolhe o destino, grava o resultado e traduz cada falha em estado de execucao.
 */
let app: SqliteTestContext;
let workspace: AgentWorkspace;
let temp: TempAgentsDatabase;
let store: AgentsStore;

beforeAll(async () => {
  app = await createSqliteTestContext();
  workspace = new AgentWorkspace({
    tasks: new SqliteTaskRepository(app.db),
    artifacts: new SqliteArtifactRepository(app.db),
    taskCards: new SqliteTaskCardQuery(app.db),
    projects: new SqliteProjectQuery(app.db),
    batchWriter: new SqliteEntityBatchWriter(app.db),
  });
}, 60_000);
afterAll(async () => {
  await app?.stop();
});
beforeEach(() => {
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database, { cancelPollMs: 20 });
});
afterEach(() => temp.cleanup());

const workers: AgentWorker[] = [];
afterEach(async () => {
  for (const worker of workers.splice(0)) await worker.shutdown();
});

/** Roda o worker com o handler montado e espera a execucao chegar a um estado final. */
async function runTurn(runId: string, options: Partial<ChatTurnHandlerOptions> = {}) {
  const handler = createChatTurnHandler({ workspace, appDatabase: app.database, ...options });
  const worker = new AgentWorker({ store, handlers: { "chat-turn": handler }, heartbeatMs: 0 });
  workers.push(worker);
  await worker.tick();
  await worker.idle();
  const run = await store.runs.get(runId);
  if (!run) throw new Error("run sumiu");
  return { run, worker };
}

const echo: Partial<ChatTurnHandlerOptions> = { destinations: [echoDestination], resolveDestination: resolveEcho };
const log = async (runId: string) => (await store.log.read(runId)).filter((entry) => !entry.type.startsWith("run.") && !entry.type.startsWith("job."));

test("o worker pega o turno, o destino escreve as atualizacoes e o texto dele vira o resultado da execucao", async () => {
  const { run: queued } = await store.enqueueRun({ userId: "u1", kind: "chat-turn", payload: { text: "oi", route: "steps" } });

  const { run } = await runTurn(queued.id, echo);

  expect(run.status).toBe("succeeded");
  expect(run.result).toEqual({ text: "echo[0]: oi" });
  expect(run.phase).toBe("echo");
  expect((await log(run.id)).map((entry) => [entry.type, entry.payload])).toEqual([
    ["step.started", { id: "echo", agent: "echo", label: "Echo", status: "running" }],
    ["progress", { text: "echoing" }],
    ["step.finished", { id: "echo", agent: "echo", label: "Echo", status: "completed" }],
  ]);
});

test("o turno seguinte da conversa ve a pergunta e a resposta do anterior no historico", async () => {
  const { conversation } = await store.conversations.create({ userId: "u1" });
  const first = await store.enqueueTurn(conversation.id, { userId: "u1", turnId: "t1", payload: { text: "um", route: "steps" } });
  await runTurn(first.run.id, echo);
  const second = await store.enqueueTurn(conversation.id, { userId: "u1", turnId: "t2", payload: { text: "dois", route: "steps" } });

  const { run } = await runTurn(second.run.id, echo);

  expect(run.result).toEqual({ text: "echo[2]: dois" });
});

test("um payload que nao e de um turno falha sem nova tentativa e diz o que esta errado", async () => {
  const { run: queued } = await store.enqueueRun({ userId: "u1", kind: "chat-turn", payload: { route: "steps" } });

  const { run } = await runTurn(queued.id, echo);

  expect(run.status).toBe("failed");
  expect(run.error).toMatch(/text/);
  expect((await store.jobs.forRun(run.id))?.attempts).toBe(1);
});

test("um destino que nao esta registrado falha sem nova tentativa, dizendo quais existem", async () => {
  const { run: queued } = await store.enqueueRun({ userId: "u1", kind: "chat-turn", payload: { text: "oi", route: "steps" } });

  const { run } = await runTurn(queued.id, { destinations: [echoDestination], resolveDestination: () => "query" });

  expect(run.status).toBe("failed");
  expect(run.error).toMatch(/"query".*echo/);
  expect((await store.jobs.forRun(run.id))?.attempts).toBe(1);
});

test("sem configuracao a rota de passos vai ao destino agent (que pede o modelo do ambiente) e a de modelo ao destino model, ainda por implementar", async () => {
  const steps = await store.enqueueRun({ userId: "u1", kind: "chat-turn", payload: { text: "oi", route: "steps" } });
  const model = await store.enqueueRun({
    userId: "u1",
    kind: "chat-turn",
    payload: { text: "oi", route: "model", model: { provider: "anthropic", model: "claude-opus-5-5", effort: "high" } },
  });

  // Um tick pega os dois jobs (a concorrencia padrao do worker cabe os dois).
  await runTurn(steps.run.id);

  expect((await store.runs.get(steps.run.id))?.error).toMatch(/AGENT_LLM_PROVIDER/);
  expect((await store.runs.get(model.run.id))?.error).toMatch(/"model".*not implemented yet/);
});

test("um destino que devolve algo sem texto falha a execucao", async () => {
  const empty: Destination = { name: "echo", run: async () => ({}) as never };
  const { run: queued } = await store.enqueueRun({ userId: "u1", kind: "chat-turn", payload: { text: "oi", route: "steps" } });

  const { run } = await runTurn(queued.id, { destinations: [empty], resolveDestination: resolveEcho });

  expect(run.status).toBe("failed");
  expect(run.error).toMatch(/text/);
});

test("o cancelamento aborta o signal do destino e a execucao fecha como cancelada", async () => {
  let started!: () => void;
  const running = new Promise<void>((resolve) => (started = resolve));
  const waiting: Destination = {
    name: "echo",
    run: (ctx) =>
      new Promise((_, reject) => {
        started();
        ctx.signal.addEventListener("abort", () => reject(ctx.signal.reason));
      }),
  };
  const { run: queued } = await store.enqueueRun({ userId: "u1", kind: "chat-turn", payload: { text: "oi", route: "steps" } });
  const handler = createChatTurnHandler({ workspace, appDatabase: app.database, destinations: [waiting], resolveDestination: resolveEcho });
  const worker = new AgentWorker({ store, handlers: { "chat-turn": handler }, heartbeatMs: 0 });
  workers.push(worker);
  await worker.tick();
  await running;

  expect(await worker.cancel(queued.id, "u1")).toBe("requested");
  await worker.idle();

  expect((await store.runs.get(queued.id))?.status).toBe("cancelled");
});
