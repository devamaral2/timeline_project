import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentsStore, openAgentsDatabase, openUpToDateAgentsDatabase } from "@repo/agents/store";
import { createFauxModel } from "@repo/agents/testing";
import { openUpToDateAppDatabase } from "@repo/domain/persistence";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import type { SqliteDatabase } from "@repo/sqlite";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { createApiTestApp, type ApiTestApp } from "../../apps/api/src/testing/create-api-test-app";
import { createAgentsContext } from "../../apps/worker/src/agents";
import { agentWriteKey } from "../../apps/worker/src/agents/domain-capability/domain-capability";

/**
 * A fatia vertical de `agent_runs` de ponta a ponta: a API de verdade (Fastify no loopback, `app.db` e `agents.db`
 * temporarios) e o runtime do worker no mesmo processo, cada um com as suas proprias conexoes aos dois bancos, como em
 * producao. O modelo e o provedor roteirizado do pi: nenhuma chamada de rede.
 */

const GATEWAY_KEY = "agent-runs-gateway-key-with-32-characters";
const LEASE_MS = 900;
/** A consulta do cancelamento do worker (e o que a API reporta): independe do lease. */
const CANCEL_POLL_MS = 200;

let app: ApiTestApp;
let appDb: SqliteTestContext;
let dir: string;
let agentsPath: string;
const closers: (() => Promise<void> | void)[] = [];

const headers = (userId: string): Record<string, string> => ({
  "x-auth-gateway-key": GATEWAY_KEY,
  "x-auth-user-id": userId,
  "x-auth-session-id": `session-${userId}`,
});

async function call<T = unknown>(userId: string, method: string, path: string, body?: unknown): Promise<{ status: number; json: T }> {
  const response = await fetch(`${app.url}${path}`, {
    method,
    headers: { ...headers(userId), ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, json: (text ? JSON.parse(text) : undefined) as T };
}

interface Frame {
  id: number;
  update: { seq: number; type: string; data: unknown };
}

/** Le o stream SSE de uma execucao ate ele fechar (ou ate `stopAfter` frames) e devolve os frames. */
async function readStream(
  userId: string,
  runId: string,
  options: { lastEventId?: number; after?: number; stopAfter?: number } = {},
): Promise<{ status: number; frames: Frame[]; contentType: string | null }> {
  const query = options.after === undefined ? "" : `?after=${options.after}`;
  const extra: Record<string, string> = options.lastEventId === undefined ? {} : { "last-event-id": String(options.lastEventId) };
  const response = await fetch(`${app.url}/api/agent-runs/${runId}/stream${query}`, { headers: { ...headers(userId), ...extra } });
  const contentType = response.headers.get("content-type");
  if (response.status !== 200 || !response.body) return { status: response.status, frames: [], contentType };
  const frames: Frame[] = [];
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let end: number;
    while ((end = buffer.indexOf("\n\n")) >= 0) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      const id = /^id: (\d+)$/m.exec(block)?.[1];
      const data = /^data: (.*)$/m.exec(block)?.[1];
      if (id && data) frames.push({ id: Number(id), update: JSON.parse(data) });
    }
    if (options.stopAfter !== undefined && frames.length >= options.stopAfter) {
      await reader.cancel();
      break;
    }
  }
  return { status: 200, frames, contentType };
}

const until = async (check: () => Promise<boolean> | boolean, timeoutMs = 15_000, what = "a condicao") => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`${what} nao veio a tempo`);
};

interface RunDto {
  id: string;
  status: string;
  projectId: string | null;
}
interface DetailDto extends RunDto {
  project: { id: string; name: string } | null;
  tasks: { id: string; name: string; createdByRunId: string | null; project: { id: string } }[];
  artifacts: { id: string; name: string; createdByRunId: string | null }[];
}

const FINAL = ["succeeded", "failed", "cancelled"];
const finished = async (userId: string, runId: string): Promise<DetailDto> => {
  await until(async () => FINAL.includes((await call<RunDto>(userId, "GET", `/api/agent-runs/${runId}`)).json.status), 20_000, `o fim da execucao ${runId}`);
  return (await call<DetailDto>(userId, "GET", `/api/agent-runs/${runId}`)).json;
};

/** Um worker: as proprias conexoes aos dois bancos e o contexto `agents` do worker de verdade, com o modelo roteirizado. */
interface Worker {
  store: AgentsStore;
  appDatabase: SqliteDatabase;
  stop(): Promise<void>;
  /** Some sem se despedir: o agents.db deste worker fecha, o lease deixa de ser renovado. */
  crash(): void;
}
async function startWorker(options: {
  resolved: Awaited<ReturnType<typeof createFauxModel>>;
  appDatabase?: SqliteDatabase;
  warnings?: string[];
}): Promise<Worker> {
  const store = new AgentsStore(openUpToDateAgentsDatabase(agentsPath), { leaseMs: LEASE_MS, cancelPollMs: CANCEL_POLL_MS });
  const appDatabase = openUpToDateAppDatabase(appDb.path);
  const { model, streamFn } = options.resolved;
  const sink = options.warnings ?? [];
  const context = createAgentsContext({
    store,
    appDatabase: options.appDatabase ?? appDatabase,
    logger: { warn: (message: string) => sink.push(message), error: (message: string) => sink.push(message) },
    pollMs: 15,
    agent: { provider: "faux", model: "faux", resolveModel: async () => ({ model, streamFn }) },
  });
  for (const feature of context.features) await feature.start();
  let down = false;
  const worker: Worker = {
    store,
    appDatabase,
    async stop() {
      if (down) return;
      down = true;
      for (const feature of [...context.features].reverse()) await feature.stop();
      store.database.close();
      appDatabase.close();
    },
    crash() {
      down = true;
      store.database.close();
    },
  };
  closers.push(async () => {
    if (!down) await worker.stop();
  });
  return worker;
}

beforeAll(async () => {
  appDb = await createSqliteTestContext();
  dir = mkdtempSync(join(tmpdir(), "agent-runs-seam-"));
  agentsPath = join(dir, "agents.sqlite");
  openAgentsDatabase(agentsPath).close();
  app = await createApiTestApp(
    {
      API_DATABASE_PATH: appDb.path,
      AUTH_INTERNAL_SERVICE_KEY: GATEWAY_KEY,
      AI_AUTOMATION: "off",
      AGENT_CONFIG_OWNER_USER_ID: "seam-owner",
      AGENT_FILES_DIR: dir,
      AI_JOBS_POLL_MS: "60000",
      OPENROUTER_API_KEY: "",
      ANTHROPIC_API_KEY: "",
      OPENAI_API_KEY: "",
      WORKER_AGENTS_LEASE_MS: String(LEASE_MS),
      WORKER_AGENTS_CANCEL_POLL_MS: String(CANCEL_POLL_MS),
    },
    { agentsDatabasePath: agentsPath, agentRunUpdates: { pollMs: 20, keepAliveMs: 200 } },
  );
}, 120_000);

afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});
afterAll(async () => {
  await app?.close();
  await appDb?.stop();
  rmSync(dir, { recursive: true, force: true });
});

const taskRows = async (runId: string) =>
  (await appDb.query<{ id: string; idempotency_key: string; created_by_run_id: string }>(
    "SELECT id, idempotency_key, created_by_run_id FROM tasks WHERE created_by_run_id = $1",
    [runId],
  )).rows;

async function project(userId: string, name: string): Promise<string> {
  const created = await call<{ id: string }>(userId, "POST", "/api/projects", { name });
  expect(created.status).toBe(201);
  return created.json.id;
}

describe("criar, rodar no worker, gravar em app.db e acompanhar por SSE", () => {
  test("a execucao nasce na API, o worker a roda e o que o agente cria fica ligado a ela", async () => {
    const user = "seam-user-1";
    const projectId = await project(user, "Reforma");
    const resolved = await createFauxModel();
    const { faux, ai } = resolved;
    faux.setResponses([
      ai.fauxAssistantMessage([ai.fauxToolCall("create_task", { name: "Comprar tinta" }, { id: "call-1" })], { stopReason: "toolUse" }),
      ai.fauxAssistantMessage([ai.fauxToolCall("create_artifact", { name: "Lista", body: "branco" }, { id: "call-2" })], { stopReason: "toolUse" }),
      ai.fauxAssistantMessage("Pronto: tarefa e lista criadas."),
    ]);

    const created = await call<RunDto>(user, "POST", "/api/agent-runs", { prompt: "organize a reforma", projectId });
    expect(created.status).toBe(201);
    expect(created.json).toMatchObject({ status: "queued", projectId });
    const runId = created.json.id;
    expect((await call<RunDto[]>(user, "GET", `/api/agent-runs?projectId=${projectId}`)).json.map((run) => run.id)).toEqual([runId]);
    expect((await call<RunDto[]>(user, "GET", "/api/agent-runs?projectId=outro")).json).toEqual([]);
    expect((await call(user, "POST", "/api/agent-runs", { prompt: "x", projectId: "nao-existe" })).status).toBe(404);

    // O stream abre com a execucao ainda na fila e segue ao vivo ate ela acabar.
    const live = readStream(user, runId);
    const worker = await startWorker({ resolved });
    const detail = await finished(user, runId);
    const streamed = await live;

    expect(detail.status).toBe("succeeded");
    expect(detail.project).toMatchObject({ id: projectId, name: "Reforma" });
    expect(detail.tasks.map((task) => [task.name, task.createdByRunId, task.project.id])).toEqual([["Comprar tinta", runId, projectId]]);
    expect(detail.artifacts.map((item) => [item.name, item.createdByRunId])).toEqual([["Lista", runId]]);
    // A chave de idempotencia e derivada de runId + toolCallId, e a tarefa esta em app.db com ela.
    expect(await taskRows(runId)).toEqual([{ id: detail.tasks[0]?.id, idempotency_key: agentWriteKey(runId, "call-1"), created_by_run_id: runId }]);
    // Outro usuario nao ve a execucao nem o que ela criou.
    expect((await call("seam-user-2", "GET", `/api/agent-runs/${runId}`)).status).toBe(404);

    expect(streamed.status).toBe(200);
    expect(streamed.contentType).toContain("text/event-stream");
    const seqs = streamed.frames.map((frame) => frame.id);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(new Set(seqs).size).toBe(seqs.length);
    expect(streamed.frames.every((frame) => frame.id === frame.update.seq)).toBe(true);
    expect(streamed.frames[0]?.update.type).toBe("run.queued");
    expect(streamed.frames.at(-1)?.update.type).toBe("run.finished");
    const types = streamed.frames.map((frame) => frame.update.type);
    expect(types).toContain("tool.started");

    // Reconectar com o cursor entrega exatamente o que faltou, pelo cabecalho ou pelo parametro.
    const cut = streamed.frames[Math.floor(streamed.frames.length / 2)]?.id ?? 0;
    const expected = streamed.frames.filter((frame) => frame.id > cut);
    expect((await readStream(user, runId, { lastEventId: cut })).frames).toEqual(expected);
    expect((await readStream(user, runId, { after: cut })).frames).toEqual(expected);
    expect((await readStream(user, runId)).frames).toEqual(streamed.frames);
    // Uma execucao que acabou, sem nada depois do cursor: 204, que o EventSource entende como "nao reconecte".
    expect((await readStream(user, runId, { lastEventId: seqs.at(-1) })).status).toBe(204);
    // A pagina por cursor e o mesmo log.
    const page = await call<{ items: { seq: number }[]; finished: boolean }>(user, "GET", `/api/agent-runs/${runId}/updates?after=${cut}&limit=500`);
    expect(page.json.items.map((item) => item.seq)).toEqual(expected.map((frame) => frame.id));
    expect(page.json.finished).toBe(true);
    await worker.stop();
  });

  test("uma queda no meio do stream e retomada pelo cursor sem perder nem repetir", async () => {
    const user = "seam-user-3";
    const resolved = await createFauxModel();
    const { faux, ai } = resolved;
    faux.setResponses([
      ai.fauxAssistantMessage([ai.fauxToolCall("create_task", { name: "Ligar" }, { id: "call-1" })], { stopReason: "toolUse" }),
      ai.fauxAssistantMessage("feito"),
    ]);
    const run = (await call<RunDto>(user, "POST", "/api/agent-runs", { prompt: "ligue" })).json;
    const worker = await startWorker({ resolved });
    await finished(user, run.id);

    const first = await readStream(user, run.id, { stopAfter: 2 });
    const rest = await readStream(user, run.id, { lastEventId: first.frames.at(-1)?.id });
    const all = await readStream(user, run.id);

    expect([...first.frames, ...rest.frames]).toEqual(all.frames);
    await worker.stop();
  });
});

describe("cancelar", () => {
  test("uma execucao na fila para na hora", async () => {
    const user = "seam-user-4";
    const run = (await call<RunDto>(user, "POST", "/api/agent-runs", { prompt: "nunca roda" })).json;

    const cancelled = await call<{ outcome: string; maxLatencyMs: number }>(user, "POST", `/api/agent-runs/${run.id}/cancel`);

    expect(cancelled.json).toEqual({ outcome: "cancelled", maxLatencyMs: 0 });
    expect((await call<RunDto>(user, "GET", `/api/agent-runs/${run.id}`)).json.status).toBe("cancelled");
    expect((await call<{ outcome: string }>(user, "POST", `/api/agent-runs/${run.id}/cancel`)).json.outcome).toBe("finished");
    expect((await call("seam-user-2", "POST", `/api/agent-runs/${run.id}/cancel`)).status).toBe(404);
  });

  test("uma execucao no worker, outro processo, cancela na consulta do cancelamento e a latencia real cabe no que a API reportou", async () => {
    const user = "seam-user-5";
    // Um modelo lento: a execucao fica `running` tempo de sobra, no meio da resposta.
    const resolved = await createFauxModel({ tokensPerSecond: 8 });
    resolved.faux.setResponses([resolved.ai.fauxAssistantMessage("palavra ".repeat(400))]);
    const run = (await call<RunDto>(user, "POST", "/api/agent-runs", { prompt: "escreva muito" })).json;
    const worker = await startWorker({ resolved });
    await until(async () => (await call<RunDto>(user, "GET", `/api/agent-runs/${run.id}`)).json.status === "running", 15_000, "a execucao rodar");

    const requestedAt = Date.now();
    const cancel = await call<{ outcome: string; maxLatencyMs: number }>(user, "POST", `/api/agent-runs/${run.id}/cancel`);
    expect(cancel.json).toEqual({ outcome: "requested", maxLatencyMs: CANCEL_POLL_MS });
    const detail = await finished(user, run.id);
    const latency = Date.now() - requestedAt;

    expect(detail.status).toBe("cancelled");
    // O pior caso e uma consulta; a folga cobre a leitura do banco e o poll do teste.
    expect(latency).toBeLessThanOrEqual(cancel.json.maxLatencyMs + 1_000);
    const stream = await readStream(user, run.id);
    expect(stream.frames.at(-1)?.update).toMatchObject({ type: "run.finished", data: { status: "cancelled" } });
    await worker.stop();
  });
});

/** O agents.db de um worker que caiu fica como estava: o lease vence, e outro worker retoma. */
describe("queda do worker", () => {
  /**
   * `app.db` do worker A, com um ponto de espera na primeira transacao (a escrita da tarefa): `before` segura a escrita,
   * `after` segura logo depois dela, antes de a execucao gravar a resposta da ferramenta no agents.db.
   */
  function heldDatabase(real: SqliteDatabase, mode: "before" | "after") {
    let reachedResolve!: () => void;
    const reached = new Promise<void>((resolve) => (reachedResolve = resolve));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let first = true;
    const proxy = new Proxy(real, {
      get(target, property) {
        const value = Reflect.get(target, property, target) as unknown;
        if (property !== "transaction") return typeof value === "function" ? value.bind(target) : value;
        return async (...args: unknown[]) => {
          const hold = first;
          first = false;
          if (hold && mode === "before") {
            reachedResolve();
            await gate;
          }
          const result = await (value as (...inner: unknown[]) => Promise<unknown>).apply(target, args);
          if (hold && mode === "after") {
            reachedResolve();
            await gate;
          }
          return result;
        };
      },
    });
    return { database: proxy, reached, release };
  }

  async function crashAndRecover(mode: "before" | "after") {
    const user = `seam-crash-${mode}`;
    const resolved = await createFauxModel();
    const { faux, ai } = resolved;
    faux.setResponses([
      ai.fauxAssistantMessage([ai.fauxToolCall("create_task", { name: "Pagar a conta" }, { id: "call-1" })], { stopReason: "toolUse" }),
    ]);
    const run = (await call<RunDto>(user, "POST", "/api/agent-runs", { prompt: "pague" })).json;
    const heldDb = openUpToDateAppDatabase(appDb.path);
    const held = heldDatabase(heldDb, mode);
    const warnings: string[] = [];
    const workerA = await startWorker({ resolved, appDatabase: held.database, warnings });
    await held.reached;
    // A cai: o agents.db dele fecha, nada renova o lease. Seu app.db segue aberto (um processo atrasado, nao morto).
    workerA.crash();
    faux.setResponses([ai.fauxAssistantMessage("Conta paga.")]);

    const workerB = await startWorker({ resolved });
    const detail = await finished(user, run.id);
    return { user, run, detail, held, workerA, workerB, heldDb, warnings };
  }

  test("a queda depois da escrita: o worker que assume repete a chamada, e a tarefa continua uma so", async () => {
    const { run, detail, held, user } = await crashAndRecover("after");

    expect(detail.status).toBe("succeeded");
    expect(detail.tasks.map((task) => task.name)).toEqual(["Pagar a conta"]);
    expect(await taskRows(run.id)).toHaveLength(1);
    const types = (await readStream(user, run.id)).frames.map((frame) => frame.update.type);
    expect(types).toContain("run.resumed");
    expect(types.at(-1)).toBe("run.finished");
    held.release();
  });

  test("o worker atrasado que acorda depois escreve em app.db com a mesma chave e nao duplica", async () => {
    const { run, detail, held, user, workerA, heldDb } = await crashAndRecover("before");

    expect(detail.status).toBe("succeeded");
    expect(await taskRows(run.id)).toHaveLength(1);
    const before = (await readStream(user, run.id)).frames;

    // O A acorda tarde e termina a escrita que tinha parada: a mesma chave de runId + toolCallId.
    held.release();
    await new Promise((resolve) => setTimeout(resolve, 400));

    expect(await taskRows(run.id)).toHaveLength(1);
    expect((await call<DetailDto>(user, "GET", `/api/agent-runs/${run.id}`)).json.tasks).toHaveLength(1);
    // O log da execucao nao ganhou nada do atrasado (aqui porque o agents.db dele fechou; o fencing de um worker vivo que perdeu
    // o lease esta provado em packages/agents/src/run-agent.integration.test.ts, "retomada depois de uma queda").
    expect((await readStream(user, run.id)).frames).toEqual(before);
    expect((await call<RunDto>(user, "GET", `/api/agent-runs/${run.id}`)).json.status).toBe("succeeded");
    void workerA;
    heldDb.close();
  });
});

describe("sem o runtime", () => {
  test("a API que nao abriu o agents.db responde 503 em vez de cair", async () => {
    const bare = await createApiTestApp({
      API_DATABASE_PATH: appDb.path,
      AUTH_INTERNAL_SERVICE_KEY: GATEWAY_KEY,
      AI_AUTOMATION: "off",
      AGENT_CONFIG_OWNER_USER_ID: "seam-owner",
      AGENT_FILES_DIR: dir,
      AI_JOBS_POLL_MS: "60000",
    });
    try {
      const response = await fetch(`${bare.url}/api/agent-runs`, { headers: headers("seam-user-6") });
      expect(response.status).toBe(503);
    } finally {
      await bare.close();
    }
  });
});
