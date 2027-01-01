import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AgentsStore, openAgentsDatabase } from "@repo/agents/store";
import { MAX_MACHINE_GENERATION_CHUNK, type MachineOrder, machineProviderId } from "@repo/contracts";
import { machineGenerationJobSchema, machineGenerationReceiptSchema, machineOrderSchema } from "@repo/contracts/schemas";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { as } from "../testing/auth-badges";
import { type ApiTestApp, createApiTestApp } from "../testing/create-api-test-app";

/**
 * O que o agente pede a um modelo do computador da pessoa (ADR 0107), pela API de verdade sobre o `app.db` e o `agents.db` migrados: a
 * ordem pelo long poll, o pedido pego uma vez so, os pedacos da resposta e o isolamento entre pessoas. O worker e simulado pelo
 * repositorio que ele usa, e o app do computador pelas rotas que ele chama.
 */

let ctx: SqliteTestContext;
let app: ApiTestApp;
let agents: AgentsStore;
let agentsDir: string;
let now = new Date();
let ana = "ana";
let bia = "bia";
const WAIT_MS = 600;

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  agentsDir = mkdtempSync(join(tmpdir(), "machine-orders-agents-"));
  const agentsPath = join(agentsDir, "agents.sqlite");
  openAgentsDatabase(agentsPath).close();
  app = await createApiTestApp({ API_DATABASE_PATH: ctx.path }, { clock: () => now, agentsDatabasePath: agentsPath, machineOrders: { waitMs: WAIT_MS, recheckMs: 40 } });
  agents = app.runtime.agents as AgentsStore;
  // Sem o catalogo que o worker publica, ninguem tem modelo a escolher.
  await agents.providerCatalog.publish([{ id: "groq", name: "Groq", defaultModel: "m", models: [{ id: "m", name: "M", efforts: [] }] }]);
}, 180_000);

// O `agents.db` e o mesmo entre os testes (o `reset` e do `app.db`): cada teste tem as pessoas dele.
beforeEach(async () => {
  await ctx.reset();
  now = new Date();
  ana = `ana-${randomUUID()}`;
  bia = `bia-${randomUUID()}`;
});

afterAll(async () => {
  await app?.close();
  await ctx?.stop();
  rmSync(agentsDir, { recursive: true, force: true });
});

interface Reply { status: number; json: any }
async function call(method: string, path: string, { userId = ana, body }: { userId?: string; body?: unknown } = {}): Promise<Reply> {
  const response = await fetch(`${app.url}${path}`, {
    method,
    headers: { ...as(userId), ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, json: text ? JSON.parse(text) : undefined };
}

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const MODEL = "bonsai-2-4b";
const REQUEST = { model: MODEL, stream: true, messages: [{ role: "user", content: "crie uma caminhada" }] };
const report = (n: number, userId = ana) =>
  call("PUT", `/api/ai/machines/${id(n)}`, {
    userId,
    body: {
      name: "mesa-linux", os: "linux", appVersion: "0.4.2", programs: [], handledRequestId: 0,
      models: [{ id: MODEL, name: "Bonsai 2 4B", company: "PrismML", companyId: "prism-ml", bytes: 1_212_103_520, fit: "good", state: "ready", downloadedBytes: null, failure: null }],
    },
  });
const ask = (n: number, userId = ana) => agents.machineGenerations.create({ userId, machineId: id(n), modelId: MODEL, request: REQUEST });
const claim = (n: number, generation: string, userId = ana) => call("POST", `/api/ai/machines/${id(n)}/generations/${generation}/claim`, { userId });
const output = (n: number, generation: string, body: unknown, userId = ana) => call("POST", `/api/ai/machines/${id(n)}/generations/${generation}/output`, { userId, body });

/** Um long poll como o app o faz: le o corpo todo (ele acaba sozinho) e devolve as ordens dos frames `data:`. */
async function poll(n: number, userId = ana): Promise<{ status: number; orders: MachineOrder[]; ms: number }> {
  const started = Date.now();
  const response = await fetch(`${app.url}/api/ai/machines/${id(n)}/orders`, { headers: as(userId) });
  const text = await response.text();
  const orders = text.split("\n").filter((line) => line.startsWith("data: ")).map((line) => machineOrderSchema.parse(JSON.parse(line.slice(6))));
  return { status: response.status, orders, ms: Date.now() - started };
}

describe("o long poll das ordens", () => {
  it("entrega o pedido feito antes ou durante a espera, so com o id e o modelo, ate o app pegar", async () => {
    await report(1);
    const waiting = poll(1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const generation = await ask(1);

    const first = await waiting;
    expect(first.orders).toEqual([{ id: generation, kind: "generate", modelId: MODEL }]);
    expect(first.ms).toBeLessThan(WAIT_MS);
    expect((await poll(1)).orders).toHaveLength(1);
    await claim(1, generation);
    expect((await poll(1)).orders).toEqual([]);
  });

  it("sem ordem acaba vazio no tempo dele, e um poll novo encerra o anterior", async () => {
    await report(1);
    const old = poll(1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const fresh = poll(1);
    expect((await old).ms).toBeLessThan(WAIT_MS - 50);
    const empty = await fresh;
    expect(empty).toMatchObject({ status: 200, orders: [] });
    expect(empty.ms).toBeGreaterThanOrEqual(WAIT_MS - 50);
  });

  it("o computador de outra pessoa nao existe, e um id estranho e recusado", async () => {
    await report(1);
    await ask(1);
    expect((await poll(1, bia)).status).toBe(404);
    expect((await call("GET", "/api/ai/machines/nao-e-uuid/orders")).status).toBe(400);
  });
});

describe("gerar no computador", () => {
  it("o pedido inteiro sai uma vez so, e os pedacos chegam a quem espera", async () => {
    await report(1);
    const generation = await ask(1);

    const job = await claim(1, generation);
    expect(job.status).toBe(200);
    expect(machineGenerationJobSchema.parse(job.json)).toEqual({ modelId: MODEL, request: REQUEST });
    expect((await claim(1, generation)).status).toBe(404);

    expect(machineGenerationReceiptSchema.parse((await output(1, generation, { seq: 0, text: "" })).json)).toEqual({ wanted: true });
    await output(1, generation, { seq: 1, status: 200, text: "data: olá" });
    await output(1, generation, { seq: 1, status: 200, text: "data: olá" });
    await output(1, generation, { seq: 2, text: "\n\n", done: true });
    expect(await agents.machineGenerations.progress(generation, -1)).toMatchObject({
      state: "done", status: 200, chunks: [{ seq: 1, text: "data: olá" }, { seq: 2, text: "\n\n" }],
    });
  });

  it("quando ninguem mais espera, a resposta manda o app parar", async () => {
    await report(1);
    const generation = await ask(1);
    await claim(1, generation);
    await agents.machineGenerations.remove(generation);
    expect((await output(1, generation, { seq: 0, text: "data: a" })).json).toEqual({ wanted: false });
  });

  it("outra pessoa e outro computador nem pegam nem escrevem", async () => {
    await report(1);
    await report(2);
    await report(1, bia);
    const generation = await ask(1);
    expect((await claim(1, generation, bia)).status).toBe(404);
    expect((await claim(2, generation)).status).toBe(404);
    await claim(1, generation);
    expect((await output(1, generation, { seq: 0, text: "invadido", done: true }, bia)).json).toEqual({ wanted: false });
    expect((await output(2, generation, { seq: 0, text: "invadido", done: true })).json).toEqual({ wanted: false });
    expect(await agents.machineGenerations.progress(generation, -1)).toMatchObject({ state: "running", chunks: [] });
  });

  it("recusa o pedaco fora do contrato sem repetir o que o modelo escreveu, e o maior que cabe passa mesmo todo escapado", async () => {
    await report(1);
    const generation = await ask(1);
    await claim(1, generation);
    for (const body of [{ seq: 0, text: "segredo", url: "http://x" }, { seq: -1, text: "segredo" }, { seq: 0, text: "segredo".repeat(MAX_MACHINE_GENERATION_CHUNK) }]) {
      const refused = await output(1, generation, body);
      expect([400, 413]).toContain(refused.status);
      expect(JSON.stringify(refused.json)).not.toContain("segredo");
    }
    expect((await output(1, generation, { seq: 0, text: "\u0001".repeat(MAX_MACHINE_GENERATION_CHUNK) })).status).toBe(200);
    expect((await claim(1, "nao-e-uuid")).status).toBe(400);
  });
});

describe("o computador entre os modelos da conversa", () => {
  it("ligado, entra nas opcoes com o nome dele e a empresa do modelo; desligado, sai; o de outra pessoa nunca aparece", async () => {
    await report(1);
    const connections = async (userId = ana) => {
      const options = (await call("GET", "/api/requests/model/options", { userId })).json;
      return (options?.companies ?? []).flatMap((company: any) => company.models.flatMap((model: any) => model.connections.map((connection: any) => ({ ...connection, company: company.name, label: model.name }))))
        .filter((connection: any) => connection.provider === machineProviderId(id(1)));
    };
    expect(await connections()).toMatchObject([{ company: "PrismML", label: "Bonsai 2 4B", model: MODEL, name: "mesa-linux", efforts: ["none", "medium"] }]);
    expect(await connections(bia)).toEqual([]);
    now = new Date(now.getTime() + 10 * 60 * 1000);
    expect(await connections()).toEqual([]);
  });

  it("nao aceita chave: um computador nao e um servico com segredo", async () => {
    await report(1);
    const saved = await call("PUT", `/api/ai/vault/${machineProviderId(id(1))}`, { body: { value: "sk-uma-chave-qualquer-0123456789" } });
    expect(saved).toMatchObject({ status: 404 });
  });
});
