import { FREE_LIMIT_REACHED_CODE, type RequestDto } from "@repo/contracts";
import { generateVaultKeyPair } from "@repo/vault/keygen";
import { loadVaultKeyring } from "@repo/vault/open";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { AGENT_MODEL } from "../e2e/model-mocks.mjs";
import { type ApiWorkerSeam, startApiWorkerSeam, startHttpModelMock, until } from "../integration/api-worker-seam";

/**
 * O uso gratis de ponta a ponta (spec #436, ticket #489): uma conta nova, sem chave nenhuma, manda uma mensagem pela rota e
 * recebe a resposta pelo caminho de producao do worker, com o modelo do app e a chave dele; no limite, a criacao e recusada.
 */
const USER = "free-usage-new-account";
const APP_KEY = "sk-or-chave-do-app-de-mentira-0123456789";
const AMBIENT = "sentinela-do-ambiente";
const pair = generateVaultKeyPair(1);
const keyring = loadVaultKeyring(pair.privateKey);

let seam: ApiWorkerSeam;
let stopMock: () => void;
let restoreFetch: () => void;
const sent: { authorization: string; body: string }[] = [];

beforeAll(async () => {
  stopMock = startHttpModelMock();
  // Depois do mock: anota a credencial e o corpo de cada chamada ao provedor de mentira.
  const mocked = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.url.startsWith("https://openrouter.ai/")) {
      sent.push({ authorization: request.headers.get("authorization") ?? "", body: await request.clone().text() });
    }
    return mocked(input, init);
  };
  restoreFetch = () => {
    globalThis.fetch = mocked;
  };
  seam = await startApiWorkerSeam({ apiEnv: { VAULT_PUBLIC_KEY: pair.publicKey } });
}, 120_000);
afterEach(async () => {
  await seam.stopWorkers();
  vi.unstubAllEnvs();
});
afterAll(async () => {
  restoreFetch?.();
  await seam?.close();
  stopMock?.();
});

it("a conta nova sem chave conversa com o modelo e a chave do app, e no limite a criacao e recusada", async () => {
  await seam.startWorker({ http: true, vaultKeyring: keyring, freeUsage: { apiKey: APP_KEY, settings: { model: AGENT_MODEL, limit: 1 } } });
  vi.stubEnv("OPENROUTER_API_KEY", AMBIENT);

  const created = await seam.call<{ requestId: string }>(USER, "POST", "/api/requests", { userId: USER, text: "oi sem roteiro", clientMessageId: "m1" });
  expect(created.status).toBe(202);
  const read = async () => (await seam.call<RequestDto>(USER, "GET", `/api/requests/${created.json.requestId}`)).json;
  await until(async () => !["queued", "running"].includes((await read()).status), 20_000, "o fim do pedido gratis");

  expect(await read()).toMatchObject({ status: "completed", turns: [{ answeredBy: { provider: "openrouter", model: AGENT_MODEL } }] });
  expect(sent.length).toBeGreaterThan(0);
  expect(new Set(sent.map((request) => request.authorization))).toEqual(new Set([`Bearer ${APP_KEY}`]));
  for (const request of sent) {
    expect(JSON.parse(request.body)).toMatchObject({ model: AGENT_MODEL, provider: { data_collection: "deny", zdr: true } });
  }

  const refused = await seam.call<{ code: string; used: number; limit: number }>(USER, "POST", "/api/requests", { userId: USER, text: "mais um", clientMessageId: "m2" });
  expect(refused.status).toBe(403);
  expect(refused.json).toMatchObject({ code: FREE_LIMIT_REACHED_CODE, used: 1, limit: 1 });
}, 60_000);

it("a voz conta no uso gratis como qualquer mensagem: com saldo sai com a chave do app, e no limite e recusada sem gastar (#491)", async () => {
  const user = "free-usage-voice";
  await seam.startWorker({ http: true, vaultKeyring: keyring, freeUsage: { apiKey: APP_KEY, settings: { model: AGENT_MODEL, limit: 1 } } });
  sent.length = 0;
  const speak = <T>(clientMessageId: string) => seam.call<T>(user, "POST", "/api/requests/voice", { userId: user, transcript: "voz-http-tarefa 1: comecei a estudar", clientMessageId });

  const created = await speak<{ requestId: string }>("v-1");
  expect(created.status).toBe(202);
  const read = async () => (await seam.call<RequestDto>(user, "GET", `/api/requests/${created.json.requestId}`)).json;
  await until(async () => !["queued", "running"].includes((await read()).status), 20_000, "o fim do pedido de voz");

  expect(await read()).toMatchObject({ status: "completed" });
  expect(new Set(sent.map((request) => request.authorization))).toEqual(new Set([`Bearer ${APP_KEY}`]));

  const calls = sent.length;
  const refused = await speak<{ code: string }>("v-2");
  expect(refused.status).toBe(403);
  expect(refused.json).toMatchObject({ code: FREE_LIMIT_REACHED_CODE });
  expect(sent.length).toBe(calls);
}, 60_000);

it("a API so sabe da oferta pelo que o worker grava: um worker reiniciado com outro limite, ou sem oferta, vale sem reiniciar a API (ADR 0071)", async () => {
  const user = "free-usage-oferta";
  const usage = async () => (await seam.call<{ status: string; limit?: number }>(user, "GET", "/api/ai/free-usage")).json;
  const start = (settings?: { model: string; limit: number }) =>
    seam.startWorker({ http: true, vaultKeyring: keyring, freeUsage: { apiKey: APP_KEY, ...(settings ? { settings } : {}) } });
  await seam.stopWorkers();

  await start({ model: AGENT_MODEL, limit: 3 });
  expect(await usage()).toMatchObject({ status: "limited", limit: 3 });
  await seam.stopWorkers();

  await start({ model: AGENT_MODEL, limit: 8 });
  expect(await usage()).toMatchObject({ status: "limited", limit: 8 });
  await seam.stopWorkers();

  await start();
  expect(await usage()).toEqual({ status: "off" });
}, 60_000);
