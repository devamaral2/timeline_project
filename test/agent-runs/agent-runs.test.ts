import { createAgentsStoreOpener } from "@repo/agents/store/testing";
import { createFauxModel } from "@repo/agents/testing";
import { openUpToDateAppDatabase } from "@repo/domain/persistence";
import type { SqliteDatabase } from "@repo/sqlite";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { createApiTestApp } from "../../apps/api/src/testing/create-api-test-app";
import { agentWriteKey } from "../../apps/worker/src/agents/domain-capability/domain-capability";
import { type ApiWorkerSeam, type DetailDto, GATEWAY_KEY, type RunDto, startApiWorkerSeam, until } from "../integration/api-worker-seam";

/**
 * A fatia vertical de `agent_runs` de ponta a ponta: a API de verdade (Fastify no loopback, `app.db` e `agents.db`
 * temporarios) e o runtime do worker no mesmo processo, cada um com as suas proprias conexoes aos dois bancos, como em
 * producao (a costura e `test/integration/api-worker-seam.ts`). O modelo e o provedor roteirizado do pi: nenhuma chamada de rede.
 */

let seam: ApiWorkerSeam;

const call = <T = unknown>(userId: string, method: string, path: string, body?: unknown) => seam.call<T>(userId, method, path, body);
const readStream = (...args: Parameters<ApiWorkerSeam["readStream"]>) => seam.readStream(...args);
const finished = (userId: string, runId: string) => seam.finished(userId, runId);
const startWorker = (options: Parameters<ApiWorkerSeam["startWorker"]>[0]) => seam.startWorker(options);
const headers = (userId: string) => seam.headers(userId);
const appDb = { get path() { return seam.appDb.path; }, query: <T>(sql: string, params?: unknown[]) => seam.appDb.query<T>(sql, params) };

beforeAll(async () => {
  seam = await startApiWorkerSeam();
}, 120_000);

const stores = createAgentsStoreOpener(() => seam.agentsPath);
afterEach(async () => {
  await seam.stopWorkers();
  stores.closeAll();
});
afterAll(() => seam.close());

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

  test("uma execucao no worker, outro processo, cancela na consulta de cancelamento do worker e a latencia real cabe no que a API reportou", async () => {
    const user = "seam-user-5";
    // Um modelo lento: a execucao fica `running` tempo de sobra, no meio da resposta.
    const resolved = await createFauxModel({ tokensPerSecond: 8 });
    resolved.faux.setResponses([resolved.ai.fauxAssistantMessage("palavra ".repeat(400))]);
    const run = (await call<RunDto>(user, "POST", "/api/agent-runs", { prompt: "escreva muito" })).json;
    const worker = await startWorker({ resolved });
    await until(async () => (await call<RunDto>(user, "GET", `/api/agent-runs/${run.id}`)).json.status === "running", 15_000, "a execucao rodar");

    const requestedAt = Date.now();
    const cancel = await call<{ outcome: string; maxLatencyMs: number }>(user, "POST", `/api/agent-runs/${run.id}/cancel`);
    expect(cancel.json).toEqual({ outcome: "requested", maxLatencyMs: seam.cancelPollMs });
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
      AGENT_CONFIG_OWNER_USER_ID: "seam-owner",
      AGENT_FILES_DIR: seam.dir,
    });
    try {
      const response = await fetch(`${bare.url}/api/agent-runs`, { headers: headers("seam-user-6") });
      expect(response.status).toBe(503);
    } finally {
      await bare.close();
    }
  });
});

/**
 * Por ultimo no arquivo, de proposito: estes testes deixam execucoes na fila (sem worker), e um worker de um teste anterior
 * as pegaria no lugar das execucoes dele.
 */
/** Uma chamada com cabecalhos a mais (o `Idempotency-Key`), que a `call` da costura nao leva. */
async function post(userId: string, path: string, body: unknown, extra: Record<string, string> = {}) {
  const response = await fetch(`${seam.app.url}${path}`, {
    method: "POST",
    headers: { ...headers(userId), "content-type": "application/json", ...extra },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, replayed: response.headers.get("idempotent-replayed"), json: (text ? JSON.parse(text) : undefined) as RunDto & { error?: string } };
}

/** O `agents.db` da costura aberto de fora, como o worker o abre: onde as conversas sao criadas (nenhuma rota as cria ainda). */
const openAgentsStore = () => stores.open();

describe("fase, conversa e metadados da execucao", () => {
  test("a execucao solta sai com fase nula, sem conversa e sem metadados, na lista e no detalhe", async () => {
    const user = "seam-meta-1";
    const created = await call<RunDto>(user, "POST", "/api/agent-runs", { prompt: "solta" });
    expect(created.json).toMatchObject({ phase: null, conversationId: null, meta: {} });

    expect((await call<RunDto[]>(user, "GET", "/api/agent-runs")).json[0]).toMatchObject({ id: created.json.id, phase: null, conversationId: null, meta: {} });
    expect((await call<DetailDto>(user, "GET", `/api/agent-runs/${created.json.id}`)).json).toMatchObject({ phase: null, conversationId: null, meta: {} });
  });

  test("a fase e os metadados do banco chegam tipados, sem as chaves que o contrato nao conhece nem o valor de tipo errado", async () => {
    const user = "seam-meta-2";
    const run = (await call<RunDto>(user, "POST", "/api/agent-runs", { prompt: "com metadados" })).json;
    const store = openAgentsStore();
    try {
      await store.runs.update(run.id, { phase: "awaiting_transcription", meta: { title: "Tinta", url: "https://x.test", attempt: 2, segredo: "x", situation: "lixo" } });
    } finally {
      store.database.close();
    }

    const detail = (await call<DetailDto>(user, "GET", `/api/agent-runs/${run.id}`)).json as DetailDto & { phase: string; meta: unknown };
    expect(detail.phase).toBe("awaiting_transcription");
    expect(detail.meta).toEqual({ title: "Tinta", url: "https://x.test", attempt: 2 });
  });
});

describe("a situacao da execucao", () => {
  test("o dono decide pela execucao que acabou, mas quem guarda e a thread: o PUT responde na linguagem antiga e a thread mostra a nova", async () => {
    const user = "seam-situation-1";
    const run = (await call<RunDto>(user, "POST", "/api/agent-runs", { prompt: "revise" })).json;
    await call(user, "POST", `/api/agent-runs/${run.id}/cancel`);

    const bookmarked = await call<RunDto & { meta: { situation?: string } }>(user, "PUT", `/api/agent-runs/${run.id}/situation`, { situation: "bookmarked" });
    expect(bookmarked.status).toBe(200);
    expect(bookmarked.json).toMatchObject({ id: run.id, status: "cancelled", meta: { situation: "bookmarked" } });
    const reviewed = await call<RunDto>(user, "PUT", `/api/agent-runs/${run.id}/situation`, { situation: "reviewed" });
    expect(reviewed.json).toMatchObject({ meta: { situation: "reviewed" } });

    // O detalhe e a lista derivam `meta.situation` da thread (a execucao em si nao guarda nada); Revisada finaliza a thread (ADR 0045: nao ha thread sem situacao).
    expect((await call<DetailDto>(user, "GET", `/api/agent-runs/${run.id}`)).json).toMatchObject({ meta: { situation: "reviewed" } });
    expect((await call<RunDto[]>(user, "GET", "/api/agent-runs")).json[0]).toMatchObject({ id: run.id, meta: { situation: "reviewed" } });
    const threadId = (await call<{ threadId: string }>(user, "GET", `/api/agent-runs/${run.id}`)).json.threadId;
    expect((await call<{ situation: string | null }>(user, "GET", `/api/threads/${threadId}`)).json.situation).toBe("finished");
    await call(user, "PUT", `/api/agent-runs/${run.id}/situation`, { situation: "bookmarked" });
    expect((await call<{ situation: string | null }>(user, "GET", `/api/threads/${threadId}`)).json.situation).toBe("reserved");
    expect((await call<DetailDto>(user, "GET", `/api/agent-runs/${run.id}`)).json).toMatchObject({ meta: { situation: "bookmarked" } });
  });

  test("execucao de outro usuario e inexistente sao 404, valor ou campo invalido e 400, e execucao ainda aberta e 409", async () => {
    const user = "seam-situation-2";
    const finished = (await call<RunDto>(user, "POST", "/api/agent-runs", { prompt: "acabou" })).json;
    await call(user, "POST", `/api/agent-runs/${finished.id}/cancel`);
    const open = (await call<RunDto>(user, "POST", "/api/agent-runs", { prompt: "na fila" })).json;
    const path = (id: string) => `/api/agent-runs/${id}/situation`;

    expect((await call("seam-situation-other", "PUT", path(finished.id), { situation: "reviewed" })).status).toBe(404);
    expect((await call(user, "PUT", path("nao-existe"), { situation: "reviewed" })).status).toBe(404);
    expect((await call(user, "PUT", path(finished.id), { situation: "arquivada" })).status).toBe(400);
    expect((await call(user, "PUT", path(finished.id), {})).status).toBe(400);
    expect((await call(user, "PUT", path(finished.id), { situation: "reviewed", extra: 1 })).status).toBe(400);
    expect((await call(user, "PUT", path(open.id), { situation: "reviewed" })).status).toBe(409);
    // Nada disso gravou: o dono ainda nao escolheu, e a de outro usuario nao foi tocada.
    expect((await call<DetailDto>(user, "GET", `/api/agent-runs/${finished.id}`)).json).toMatchObject({ meta: {} });
  });
});

describe("turnos de uma conversa", () => {
  async function conversation(userId: string, extra: { projectId?: string; kind?: "chat" | "local" } = {}): Promise<string> {
    const store = openAgentsStore();
    try {
      return (await store.conversations.create({ userId, ...extra })).conversation.id;
    } finally {
      store.database.close();
    }
  }

  test("o turno entra na conversa do usuario, e o detalhe e a lista dizem de que conversa ele e", async () => {
    const user = "seam-turn-1";
    const conversationId = await conversation(user);

    const first = await post(user, "/api/agent-runs", { prompt: "primeiro", conversationId }, { "idempotency-key": "turn-1-a" });
    const second = await post(user, "/api/agent-runs", { prompt: "segundo", conversationId }, { "idempotency-key": "turn-1-b" });

    expect(first.status).toBe(201);
    expect(first.json).toMatchObject({ status: "queued", conversationId, prompt: "primeiro", kind: "general-agent" });
    expect(second.json.id).not.toBe(first.json.id);
    expect((await call<DetailDto>(user, "GET", `/api/agent-runs/${first.json.id}`)).json).toMatchObject({ conversationId });
    expect((await call<RunDto[]>(user, "GET", "/api/agent-runs")).json.map((run) => [run.id, (run as { conversationId?: string }).conversationId])).toEqual([
      [second.json.id, conversationId],
      [first.json.id, conversationId],
    ]);
  });

  test("repetir a mesma chave de idempotencia devolve o mesmo turno, e nao abre um segundo", async () => {
    const user = "seam-turn-2";
    const conversationId = await conversation(user);

    const first = await post(user, "/api/agent-runs", { prompt: "uma vez so", conversationId }, { "idempotency-key": "turn-2-a" });
    const again = await post(user, "/api/agent-runs", { prompt: "uma vez so", conversationId }, { "idempotency-key": "turn-2-a" });
    const different = await post(user, "/api/agent-runs", { prompt: "outra coisa", conversationId }, { "idempotency-key": "turn-2-a" });

    expect(again).toMatchObject({ status: 201, replayed: "true" });
    expect(again.json.id).toBe(first.json.id);
    expect(different.status).toBe(422);
    expect((await call<RunDto[]>(user, "GET", "/api/agent-runs")).json).toHaveLength(1);
  });

  test("a conversa que nao existe, a de outro usuario e a local sao 404 iguais, e nada e aberto", async () => {
    const user = "seam-turn-3";
    const theirs = await conversation("seam-turn-3-other");
    const local = await conversation(user, { kind: "local" });

    for (const conversationId of ["nao-existe", theirs, local]) {
      const refused = await post(user, "/api/agent-runs", { prompt: "x", conversationId });
      expect(refused.status).toBe(404);
      expect(refused.json.error).toBe("Conversation not found");
    }
    expect((await call<RunDto[]>(user, "GET", "/api/agent-runs")).json).toEqual([]);
    expect((await call<RunDto[]>("seam-turn-3-other", "GET", "/api/agent-runs")).json).toEqual([]);
  });

  test("o turno herda o projeto da conversa; um projectId diferente e 400 e o mesmo passa; conversationId vazio e 400", async () => {
    const user = "seam-turn-4";
    const projectId = await project(user, "Casa");
    const conversationId = await conversation(user, { projectId });

    const inherited = await post(user, "/api/agent-runs", { prompt: "herda", conversationId });
    expect(inherited.json).toMatchObject({ projectId, conversationId });
    expect((await post(user, "/api/agent-runs", { prompt: "mesmo", conversationId, projectId })).status).toBe(201);
    expect((await post(user, "/api/agent-runs", { prompt: "outro", conversationId, projectId: "outro" })).status).toBe(400);
    expect((await post(user, "/api/agent-runs", { prompt: "vazio", conversationId: "" })).status).toBe(400);
  });
});
