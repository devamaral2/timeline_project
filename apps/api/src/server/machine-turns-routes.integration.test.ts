import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openAgentsDatabase, type AgentsStore } from "@repo/agents/store";
import { MACHINE_ORDER_FAILURE_TEXTS, MACHINE_ORDER_VALID_SECONDS, type MachineOrder } from "@repo/contracts";
import { machineOrderAcceptanceSchema, machineOrderSchema, machineTurnAcceptedSchema } from "@repo/contracts/schemas";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { as } from "../testing/auth-badges";
import { type ApiTestApp, createApiTestApp } from "../testing/create-api-test-app";

/**
 * O turno que o web pede a um modelo do computador (spec #524, ADR 0093) pela API de verdade, sobre o `app.db` e o `agents.db`
 * migrados: o envio, a ordem entregue por long poll, o "sim" do app, o vencimento, a parada e o isolamento entre pessoas. O
 * app do computador e simulado por quem chama as mesmas rotas que ele chama.
 */

let ctx: SqliteTestContext;
let app: ApiTestApp;
let agents: AgentsStore;
let agentsDir: string;
let now = new Date("2026-12-24T12:00:00.000Z");
/** O `agents.db` e o mesmo entre os testes (o `reset` e do `app.db`): cada teste tem as pessoas dele. */
let ana = "ana";
let bia = "bia";
const WAIT_MS = 600;

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  agentsDir = mkdtempSync(join(tmpdir(), "machine-turns-agents-"));
  const agentsPath = join(agentsDir, "agents.sqlite");
  openAgentsDatabase(agentsPath).close();
  app = await createApiTestApp({ API_DATABASE_PATH: ctx.path }, { clock: () => now, agentsDatabasePath: agentsPath, machineOrders: { waitMs: WAIT_MS, recheckMs: 40 } });
  agents = app.runtime.agents as AgentsStore;
}, 180_000);

beforeEach(async () => {
  await ctx.reset();
  now = new Date("2026-12-24T12:00:00.000Z");
  ana = `ana-${randomUUID()}`;
  bia = `bia-${randomUUID()}`;
});

afterAll(async () => {
  await app?.close();
  await ctx?.stop();
  rmSync(agentsDir, { recursive: true, force: true });
});

interface Reply {
  status: number;
  json: any;
}

async function call(method: string, path: string, { userId = ana, body, headers }: { userId?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<Reply> {
  const response = await fetch(`${app.url}${path}`, {
    method,
    headers: { ...(headers ?? as(userId)), ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, json: text ? JSON.parse(text) : undefined };
}

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const MODEL = "bonsai-2-4b";
const model = (overrides: Record<string, unknown> = {}) => ({
  id: MODEL, name: "Bonsai 2 4B", company: "PrismML", companyId: "prism-ml", bytes: 1_212_103_520, fit: "good", state: "ready",
  downloadedBytes: null, failure: null, ...overrides,
});
const machineReport = (models: unknown[] = [model()]) => ({
  name: "mesa-linux", os: "linux", appVersion: "0.4.2", programs: [], models, handledRequestId: 0,
});
const report = (n: number, userId = ana, models?: unknown[]) => call("PUT", `/api/ai/machines/${id(n)}`, { userId, body: machineReport(models) });

const send = (n: number, body: Record<string, unknown>, userId = ana) => call("POST", `/api/ai/machines/${id(n)}/turns`, { userId, body });
const turnBody = (overrides: Record<string, unknown> = {}) => ({ id: randomUUID(), modelId: MODEL, message: "Oi, tudo bem?", ...overrides });
const accept = (n: number, order: number, userId = ana) => call("POST", `/api/ai/machines/${id(n)}/orders/${order}/accept`, { userId });
const requestOf = async (requestId: string, userId = ana) => (await call("GET", `/api/requests/${requestId}`, { userId })).json;

/** Um long poll como o app o faz: le o corpo todo (ele acaba sozinho) e devolve as ordens dos frames `data:`. */
async function poll(n: number, userId = ana, signal?: AbortSignal): Promise<{ status: number; orders: MachineOrder[]; ms: number; text: string }> {
  const started = Date.now();
  const response = await fetch(`${app.url}/api/ai/machines/${id(n)}/orders`, { headers: as(userId), ...(signal ? { signal } : {}) });
  const text = await response.text();
  const orders = text.split("\n").filter((line) => line.startsWith("data: ")).map((line) => machineOrderSchema.parse(JSON.parse(line.slice(6))));
  return { status: response.status, orders, ms: Date.now() - started, text };
}

/** O relato do app do computador sobre o turno, o mesmo `PUT /api/requests/local/:sessionId` de sempre. */
const appReports = (sessionId: string, machineId: string, turns: unknown[], projectId?: string, userId = ana) =>
  call("PUT", `/api/requests/local/${sessionId}`, { userId, body: { program: "local-model", machineId, ...(projectId ? { projectId } : {}), turns } });

describe("enviar a mensagem", () => {
  it("abre a conversa local e o turno em `preparing` na hora, com o computador dela, e grava a ordem", async () => {
    await report(1);
    const body = turnBody();

    const sent = await send(1, body);

    expect(sent.status).toBe(200);
    const accepted = machineTurnAcceptedSchema.parse(sent.json);
    expect(accepted).toEqual({ requestId: expect.any(String), turnId: body.id, created: true });
    const request = await requestOf(accepted.requestId);
    expect(request).toMatchObject({
      kind: "chat", route: "local", status: "queued", text: "Oi, tudo bem?", local: { program: "local-model", model: "Bonsai 2 4B" },
      localMachine: { id: id(1), name: "mesa-linux", online: true }, project: { name: "Geral" },
    });
    const orders = (await ctx.query<{ kind: string; state: string; session_id: string; resume: number }>("SELECT kind, state, session_id, resume FROM machine_orders")).rows;
    expect(orders).toEqual([{ kind: "turn", state: "pending", session_id: body.id, resume: 0 }]);
  });

  it("reenviar o mesmo id devolve a mesma resposta, mesmo depois do aceite, e nunca cria outra conversa nem outra ordem", async () => {
    await report(1);
    const body = turnBody();
    const first = (await send(1, body)).json;
    const [order] = (await poll(1)).orders;
    await accept(1, (order as MachineOrder).id);

    const again = await send(1, body);

    expect(again.json).toEqual({ ...first, created: false });
    expect((await ctx.query("SELECT 1 FROM machine_orders")).rows).toHaveLength(1);
    expect(await agents.conversations.list(ana, { limit: 10 })).toHaveLength(1);
  });

  it("o mesmo id com outra mensagem, outro modelo ou outro projeto e recusado", async () => {
    await report(1, ana, [model(), model({ id: "gemma-4-e4b", name: "Gemma 4 E4B" })]);
    const body = turnBody();
    await send(1, body);

    for (const changed of [{ message: "Outra coisa" }, { modelId: "gemma-4-e4b" }]) {
      const refused = await send(1, { ...body, ...changed });
      expect(refused.status).toBe(409);
      expect(refused.json).toMatchObject({ code: "turn_id_reused" });
    }
  });

  it("o texto com dado sensivel e recusado (400 sensitive_data) antes de gravar conversa ou ordem", async () => {
    await report(1);

    const sent = await send(1, turnBody({ message: "use a chave sk-abcdefghijklmnopqrstuvwxyz1234 por favor" }));

    expect(sent.status).toBe(400);
    expect(sent.json).toMatchObject({ code: "sensitive_data" });
    expect(JSON.stringify(sent.json)).not.toContain("sk-abcdefghijklmnop");
    expect((await poll(1)).orders).toEqual([]);
  });

  it("com o aceite da pessoa, a ordem leva o texto como foi escrito", async () => {
    await report(1);
    const message = "use a chave sk-abcdefghijklmnopqrstuvwxyz1234 por favor";

    const sent = await send(1, turnBody({ message, allowSensitive: true }));

    expect(sent.status).toBeLessThan(300);
    expect(JSON.stringify((await poll(1)).orders)).toContain(message);
  });

  it("recusa o computador desligado, o modelo que nao esta pronto, o que nao e da pessoa e o corpo fora do contrato", async () => {
    await report(1);
    await report(2, ana, [model({ state: "available" })]);

    expect((await send(2, turnBody())).json).toMatchObject({ code: "model_not_ready" });
    expect((await send(1, turnBody({ modelId: "gemma-4-e4b" }))).json).toMatchObject({ code: "model_not_ready" });
    expect((await send(3, turnBody())).status).toBe(404);
    expect((await send(1, turnBody(), bia)).status).toBe(404);
    expect((await send(1, { ...turnBody(), extra: 1 })).status).toBe(400);
    expect((await send(1, { ...turnBody(), message: "" })).status).toBe(400);
    expect((await send(1, { ...turnBody(), id: "x" })).status).toBe(400);
    expect((await call("POST", "/api/ai/machines/nao-uuid/turns", { body: turnBody() })).status).toBe(400);

    now = new Date(now.getTime() + 4 * 60 * 1000);
    const offline = await send(1, turnBody());
    expect(offline.status).toBe(409);
    expect(offline.json).toMatchObject({ code: "machine_offline" });
    expect((await ctx.query("SELECT 1 FROM machine_orders")).rows).toHaveLength(0);
    expect(await agents.conversations.list(ana, { limit: 10 })).toHaveLength(0);
  });

  it("so a sessao da pessoa: chave de acesso, token por execucao e sem sessao nao chegam", async () => {
    await report(1);
    expect((await call("POST", `/api/ai/machines/${id(1)}/turns`, { headers: {}, body: turnBody() })).status).toBe(401);
    for (const credential of ["access-key", "run-token"] as const) {
      const headers = as(ana, { credential });
      expect((await call("POST", `/api/ai/machines/${id(1)}/turns`, { headers, body: turnBody() })).status).toBe(403);
      expect((await call("GET", `/api/ai/machines/${id(1)}/orders`, { headers })).status).toBe(403);
      expect((await call("POST", `/api/ai/machines/${id(1)}/orders/1/accept`, { headers })).status).toBe(403);
    }
  });
});

describe("as ordens do computador (long poll) e o aceite", () => {
  it("entrega a ordem que ja esperava, com o id da sessao e `resume` falso na conversa nova, e a repete ate o aceite", async () => {
    await report(1);
    const body = turnBody();
    await send(1, body);

    const first = await poll(1);
    expect(first.orders).toEqual([
      { id: expect.any(Number), kind: "turn", turnId: body.id, sessionId: body.id, modelId: MODEL, message: "Oi, tudo bem?", projectId: expect.any(String), resume: false },
    ]);
    expect((await poll(1)).orders).toEqual(first.orders);
  });

  it("uma ordem gravada com o poll ja esperando acorda o poll sem esperar o fim da espera", async () => {
    await report(1);
    const waiting = poll(1);
    await new Promise((resolve) => setTimeout(resolve, 120));

    await send(1, turnBody());

    const result = await waiting;
    expect(result.orders).toHaveLength(1);
    expect(result.ms).toBeLessThan(WAIT_MS - 100);
  });

  it("sem ordem, a resposta acaba sozinha perto do fim da espera, vazia", async () => {
    await report(1);

    const empty = await poll(1);

    expect(empty.status).toBe(200);
    expect(empty.orders).toEqual([]);
    expect(empty.ms).toBeGreaterThanOrEqual(WAIT_MS - 50);
    expect(empty.ms).toBeLessThan(WAIT_MS + 1500);
  });

  it("o aceite e o sim de uma vez so: depois dele a ordem nao volta, e aceitar de novo repete o sim", async () => {
    await report(1);
    await send(1, turnBody());
    const [order] = (await poll(1)).orders as [MachineOrder];

    expect(machineOrderAcceptanceSchema.parse((await accept(1, order.id)).json)).toEqual({ accepted: true });
    expect((await accept(1, order.id)).json).toEqual({ accepted: true });
    expect((await poll(1)).orders).toEqual([]);
  });

  it("ordem vencida nao e aceita nem entregue, e o turno que ela abriu fecha como falho com o motivo", async () => {
    await report(1);
    const sent = (await send(1, turnBody())).json;
    const [order] = (await poll(1)).orders as [MachineOrder];
    now = new Date(now.getTime() + (MACHINE_ORDER_VALID_SECONDS + 1) * 1000);

    expect((await accept(1, order.id)).json).toEqual({ accepted: false, reason: "expired" });

    expect((await poll(1)).orders).toEqual([]);
    expect(await requestOf(sent.requestId)).toMatchObject({ status: "failed", message: MACHINE_ORDER_FAILURE_TEXTS.expired });
  });

  it("o poll fecha as ordens vencidas sozinho, sem o app aceitar nada", async () => {
    await report(1);
    const sent = (await send(1, turnBody())).json;
    now = new Date(now.getTime() + (MACHINE_ORDER_VALID_SECONDS + 1) * 1000);
    await report(1);

    expect((await poll(1)).orders).toEqual([]);

    expect(await requestOf(sent.requestId)).toMatchObject({ status: "failed", message: MACHINE_ORDER_FAILURE_TEXTS.expired });
  });

  it("ordem de outro computador, de outra pessoa ou que nao existe nao se aceita", async () => {
    await report(1);
    await report(2);
    await report(1, bia);
    await send(1, turnBody());
    const [order] = (await poll(1)).orders as [MachineOrder];

    expect((await accept(2, order.id)).json).toEqual({ accepted: false, reason: "unknown" });
    expect((await accept(1, order.id, bia)).json).toEqual({ accepted: false, reason: "unknown" });
    expect((await accept(1, 999)).json).toEqual({ accepted: false, reason: "unknown" });
    expect((await call("POST", `/api/ai/machines/${id(1)}/orders/abc/accept`)).status).toBe(400);
    expect((await poll(1, bia)).orders).toEqual([]);
    expect((await poll(2)).orders).toEqual([]);
    expect((await poll(1)).orders).toHaveLength(1);
  });

  it("dois computadores da mesma pessoa e a mesma id em duas pessoas: cada um so ve as ordens do seu", async () => {
    await report(1);
    await report(2);
    await report(1, bia);
    await send(2, turnBody({ message: "para o segundo" }));
    await send(1, turnBody({ message: "para a bia" }), bia);

    expect((await poll(1)).orders).toEqual([]);
    expect(((await poll(2)).orders[0] as { message: string }).message).toBe("para o segundo");
    expect(((await poll(1, bia)).orders[0] as { message: string }).message).toBe("para a bia");
  });

  it("o poll novo do mesmo computador encerra o anterior", async () => {
    await report(1);
    const first = poll(1);
    await new Promise((resolve) => setTimeout(resolve, 100));

    const second = poll(1);
    const ended = await first;

    expect(ended.orders).toEqual([]);
    expect(ended.ms).toBeLessThan(WAIT_MS - 150);
    await second;
  });

  it("o cliente que desconecta libera o poll, e o seguinte funciona", async () => {
    await report(1);
    const controller = new AbortController();
    const dropped = poll(1, ana, controller.signal).catch((error: unknown) => error);
    await new Promise((resolve) => setTimeout(resolve, 100));
    controller.abort();
    expect(await dropped).toBeInstanceOf(Error);

    await send(1, turnBody());
    expect((await poll(1)).orders).toHaveLength(1);
  });

  it("computador que nao existe para a pessoa nao tem poll", async () => {
    await report(1);
    expect((await poll(2)).status).toBe(404);
    expect((await poll(1, bia)).status).toBe(404);
    expect((await call("GET", "/api/ai/machines/nao-uuid/orders")).status).toBe(400);
  });
});

describe("continuar a conversa e parar", () => {
  const start = async (n = 1, userId = ana) => {
    const body = turnBody();
    const sent = (await send(n, body, userId)).json as { requestId: string; turnId: string };
    const [order] = (await poll(n, userId)).orders as [MachineOrder];
    await accept(n, order.id, userId);
    return { ...sent, order: order as MachineOrder & { kind: "turn" }, body };
  };

  it("o app relata o andamento, o texto aparece em `draft` e a segunda mensagem vai com `resume`, na mesma sessao", async () => {
    await report(1);
    const first = await start();
    const running = { id: first.turnId, message: "Oi, tudo bem?", model: "Bonsai 2 4B", status: "running", answer: "Olá, tu" };
    await appReports(first.order.sessionId, id(1), [running]);
    expect(await requestOf(first.requestId)).toMatchObject({ status: "running", draft: "Olá, tu" });
    await appReports(first.order.sessionId, id(1), [{ ...running, status: "completed", answer: "Olá, tudo bem!" }]);
    expect(await requestOf(first.requestId)).toMatchObject({ status: "completed", message: "Olá, tudo bem!" });

    const second = turnBody({ sessionId: first.requestId, message: "E amanhã?" });
    const sent = await send(1, second);

    expect(sent.json).toMatchObject({ requestId: first.requestId, turnId: second.id, created: true });
    const [order] = (await poll(1)).orders;
    expect(order).toMatchObject({ kind: "turn", turnId: second.id, sessionId: first.order.sessionId, resume: true, message: "E amanhã?" });
    expect((await requestOf(first.requestId)).turns).toHaveLength(2);
  });

  it("so o computador que tem o historico continua, e nao ha dois turnos abertos na mesma conversa", async () => {
    await report(1);
    await report(2);
    const first = await start();
    const other = await send(2, turnBody({ sessionId: first.requestId }));
    expect(other.status).toBe(409);
    expect(other.json).toMatchObject({ code: "conversation_elsewhere" });

    const busy = await send(1, turnBody({ sessionId: first.requestId }));
    expect(busy.status).toBe(409);
    expect(busy.json).toMatchObject({ code: "turn_open" });
    expect((await send(1, turnBody({ sessionId: first.requestId }), bia)).status).toBe(404);
  });

  it("a conversa de outro programa, ou de outra pessoa, nao se continua por aqui", async () => {
    await report(1);
    const claude = await call("PUT", `/api/requests/local/claude-${randomUUID()}`, {
      body: { program: "claude", turns: [{ id: `t-${randomUUID()}`, message: "oi", status: "completed", answer: "ola" }], projectId: (await requestOf((await send(1, turnBody())).json.requestId)).project.id },
    });
    expect(claude.status).toBe(200);
    const sent = await send(1, turnBody({ sessionId: claude.json.taskId }));
    expect(sent.status).toBe(404);
  });

  it("parar o turno que ainda espera o computador: a ordem e cancelada, o turno fecha e o aceite recusa", async () => {
    await report(1);
    const sent = (await send(1, turnBody())).json;
    const [order] = (await poll(1)).orders as [MachineOrder];

    const stopped = await call("POST", `/api/requests/${sent.requestId}/cancel`);

    expect(stopped.status).toBe(200);
    expect(stopped.json).toMatchObject({ status: "cancelled", message: MACHINE_ORDER_FAILURE_TEXTS.cancelled });
    expect((await accept(1, order.id)).json).toEqual({ accepted: false, reason: "cancelled" });
    expect((await poll(1)).orders).toEqual([]);
  });

  it("parar o turno que o computador ja roda: a API fecha com o texto escrito e entrega a ordem de parar", async () => {
    await report(1);
    const first = await start();
    await appReports(first.order.sessionId, id(1), [{ id: first.turnId, message: "Oi, tudo bem?", model: "Bonsai 2 4B", status: "running", answer: "Olá, tu" }]);

    const stopped = await call("POST", `/api/requests/${first.requestId}/cancel`);

    expect(stopped.json).toMatchObject({ status: "cancelled", message: "Olá, tu" });
    const [stop] = (await poll(1)).orders;
    expect(stop).toEqual({ id: expect.any(Number), kind: "stop", turnId: first.turnId, sessionId: first.order.sessionId });
    expect((await accept(1, (stop as MachineOrder).id)).json).toEqual({ accepted: true });
    expect((await poll(1)).orders).toEqual([]);
    // Parar duas vezes nao grava outra ordem de parar, e o relato atrasado do app nao reabre o turno.
    await call("POST", `/api/requests/${first.requestId}/cancel`);
    await appReports(first.order.sessionId, id(1), [{ id: first.turnId, message: "Oi, tudo bem?", model: "Bonsai 2 4B", status: "running", answer: "Olá, tu e mais" }]);
    expect(await requestOf(first.requestId)).toMatchObject({ status: "cancelled" });
    expect((await ctx.query("SELECT 1 FROM machine_orders WHERE kind = 'stop'")).rows).toHaveLength(1);
  });

  it("o turno que nasceu no app do computador (nao foi pedido daqui) continua sem cancelar pela API", async () => {
    await report(1);
    const sessionId = randomUUID();
    const projectId = (await requestOf((await send(1, turnBody())).json.requestId)).project.id;
    const created = await appReports(sessionId, id(1), [{ id: randomUUID(), message: "no app", model: "Bonsai 2 4B", status: "running" }], projectId);

    expect((await call("POST", `/api/requests/${created.json.taskId}/cancel`)).status).toBe(409);
  });

  it("o computador de outra pessoa nunca aparece na conversa: o relato com o id dele nao o traz de volta", async () => {
    await report(1);
    const projectId = (await requestOf((await send(1, turnBody())).json.requestId)).project.id;
    const sessionId = randomUUID();
    const created = await appReports(sessionId, id(1), [{ id: randomUUID(), message: "oi", model: "Bonsai 2 4B", status: "running" }], projectId, ana);
    expect((await requestOf(created.json.taskId)).localMachine).toMatchObject({ id: id(1) });

    // A Bia relata, no nome dela, uma conversa que diz estar no computador da Ana: a leitura procura o computador entre os da Bia.
    const bias = await report(1, bia);
    expect(bias.status).toBe(200);
    await call("DELETE", `/api/ai/machines/${id(1)}`, { userId: bia });
    const biaProject = (await call("GET", "/api/projects", { userId: bia })).json[0].id;
    const other = await appReports(randomUUID(), id(1), [{ id: randomUUID(), message: "oi", model: "Bonsai 2 4B", status: "running" }], biaProject, bia);
    expect((await requestOf(other.json.taskId, bia)).localMachine).toBeUndefined();
  });

  it("o isolamento: a conversa de uma pessoa nao se para nem se le por outra", async () => {
    await report(1);
    const sent = (await send(1, turnBody())).json;

    expect((await call("POST", `/api/requests/${sent.requestId}/cancel`, { userId: bia })).status).toBe(404);
    expect((await call("GET", `/api/requests/${sent.requestId}`, { userId: bia })).status).toBe(404);
    expect(await requestOf(sent.requestId)).toMatchObject({ status: "queued" });
  });
});

describe("o programa dos modelos, sem o app (ADR 0100)", () => {
  const program = (userId = ana) => as(userId, { credential: "device-key", permission: "local-models:run" });
  const own = (method: string, path: string, body?: unknown, userId = ana) => call(method, `/api/local-models/${path}`, { headers: program(userId), body });
  const answer = (turnId: string, overrides: Record<string, unknown> = {}) => ({
    program: "local-model", machineId: id(1), turns: [{ id: turnId, message: "Oi, tudo bem?", status: "completed", model: "Bonsai 2 4B", answer: "Tudo, e você?" }], ...overrides,
  });

  it("relata, recebe a ordem, aceita e escreve a resposta que a pessoa le", async () => {
    expect((await own("PUT", id(1), machineReport())).status).toBe(200);
    const sent = (await send(1, turnBody())).json;

    const response = await fetch(`${app.url}/api/local-models/${id(1)}/orders`, { headers: program() });
    const [frame] = (await response.text()).split("\n").filter((line) => line.startsWith("data: "));
    const order = machineOrderSchema.parse(JSON.parse((frame ?? "").slice(6)));
    // Antes do "sim" o turno ainda nao e dele.
    expect((await own("PUT", `${id(1)}/sessions/${sent.turnId}`, answer(sent.turnId))).status).toBe(404);
    expect((await own("POST", `${id(1)}/orders/${order.id}/accept`)).json).toEqual({ accepted: true });

    expect((await own("PUT", `${id(1)}/sessions/${sent.turnId}`, answer(sent.turnId))).status).toBe(200);
    expect(await requestOf(sent.requestId)).toMatchObject({ status: "completed", message: "Tudo, e você?" });
  });

  it("so escreve no turno que a pessoa pediu a este computador, na conversa dele", async () => {
    await report(1);
    await report(2);
    const mine = (await send(1, turnBody())).json;
    const other = (await send(2, turnBody())).json;
    for (const n of [1, 2]) await accept(n, ((await poll(n)).orders[0] as MachineOrder).id);

    const invented = randomUUID();
    expect((await own("PUT", `${id(1)}/sessions/${invented}`, answer(invented, { projectId: "qualquer" }))).status).toBe(404);
    expect((await own("PUT", `${id(1)}/sessions/${other.turnId}`, answer(other.turnId))).status).toBe(404);
    expect((await own("PUT", `${id(1)}/sessions/${other.turnId}`, answer(mine.turnId))).status).toBe(404);
    expect((await own("PUT", `${id(1)}/sessions/${mine.turnId}`, answer(mine.turnId), bia)).status).toBe(404);
    for (const bad of [answer(mine.turnId, { machineId: id(2) }), answer(mine.turnId, { program: "claude", machineId: undefined }), {}]) {
      expect((await own("PUT", `${id(1)}/sessions/${mine.turnId}`, bad)).status).toBe(400);
    }
    expect(await requestOf(other.requestId)).not.toMatchObject({ status: "completed" });
    expect(await agents.conversations.list(ana, { limit: 10 })).toHaveLength(2);

    // O projeto do corpo nao move a conversa: ele so vale no primeiro relato, e quem abriu esta foi a pessoa.
    const projects = async () => new Map((await agents.conversations.list(ana, { limit: 10 })).map(({ id: conversation, projectId }) => [conversation, projectId]));
    const before = await projects();
    expect((await own("PUT", `${id(1)}/sessions/${mine.turnId}`, answer(mine.turnId, { projectId: "de-outra-pessoa" }))).status).toBe(200);
    expect(await projects()).toEqual(before);
  });

  it("a chave dele nao abre as rotas da sessao, e a sessao e a chave de outro servico nao abrem as dele", async () => {
    await report(1);
    for (const [method, path] of [["GET", "/api/ai/machines"], ["PUT", `/api/ai/machines/${id(1)}`], ["POST", `/api/ai/machines/${id(1)}/turns`], ["GET", "/api/tasks"]] as const) {
      expect((await call(method, path, { headers: program(), ...(method === "GET" ? {} : { body: machineReport() }) })).status, `${method} ${path}`).toBe(403);
    }
    for (const headers of [as(ana), as(ana, { credential: "access-key" }), as(ana, { credential: "device-key", permission: "transcription:work" })]) {
      expect((await call("PUT", `/api/local-models/${id(1)}`, { headers, body: machineReport() })).status).toBe(403);
      expect((await call("GET", `/api/local-models/${id(1)}/orders`, { headers })).status).toBe(403);
    }
  });
});
