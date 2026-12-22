import { type DefaultModelDto } from "@repo/contracts/providers";
import type { ModelSelection, RequestDto } from "@repo/contracts";
import { CREDENTIAL_HEADER } from "@repo/contracts/access-key";
import { SqliteVaultKeyStore } from "@repo/domain/persistence";
import { Logger } from "@repo/runtime";
import { generateVaultKeyPair } from "@repo/vault/keygen";
import { loadVaultKeyring } from "@repo/vault/open";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { checkDueVaultKeys } from "../../apps/worker/src/domain/vault-key-check/vault-key-check";
import { AGENT_MODEL, AGENT_PROVIDER } from "../e2e/model-mocks.mjs";
import { type ApiWorkerSeam, type SeamWorker, startApiWorkerSeam, startHttpModelMock, until } from "../integration/api-worker-seam";

/**
 * O modelo por pessoa de ponta a ponta (spec #434, ticket #479): duas pessoas, uma delas o dono do app, ligam um provedor
 * pelo vault, escolhem o modelo padrao pela rota, conversam pelo caminho de producao do worker (a chave sai do vault e o pi
 * fala com o provedor de mentira por HTTP), apagam a chave e veem a falha com o erro proprio. As variaveis antigas de modelo
 * e de chave ficam no ambiente com um valor que, se fosse usado, apareceria no pedido. Entram todas as que o ticket #487
 * tirou da instalacao (de provedor de modelo e de servico externo): nenhuma liga provedor na API nem entra no worker.
 */
const OWNER = "default-model-owner";
const OTHER = "default-model-other";
const AMBIENT = "sentinela-do-ambiente";
const REMOVED_ENVIRONMENT_NAMES = [
  "AGENT_LLM_PROVIDER", "AGENT_LLM_MODEL", "OPENROUTER_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY",
  "EXA_API_KEY", "FIRECRAWL_API_KEY", "FIRECRAWL_API_URL", "GITHUB_MCP_TOKEN", "AI_MEMORY_URL",
];
const pollute = () => REMOVED_ENVIRONMENT_NAMES.forEach((name) => vi.stubEnv(name, AMBIENT));
const OTHER_MODEL = "google/gemini-4-neon";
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
  seam = await startApiWorkerSeam({ leaseMs: 6000, apiEnv: { VAULT_PUBLIC_KEY: pair.publicKey, MCP_OWNER_USER_ID: OWNER } });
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

/** O que o worker faz quando o provedor aceita a chave. */
const acceptKeys = (worker: SeamWorker) =>
  checkDueVaultKeys({ store: new SqliteVaultKeyStore(worker.appDatabase), keyring, checker: { check: async () => "accepted" }, logger: new Logger("test") });

/** As rotas do vault e do padrao so aceitam a sessao (a credencial que o auth carimba). */
async function withSession<T = unknown>(userId: string, method: string, path: string, body?: unknown): Promise<{ status: number; json: T }> {
  const response = await fetch(`${seam.app.url}${path}`, {
    method,
    headers: { ...seam.headers(userId), [CREDENTIAL_HEADER]: "session", ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, json: (text ? JSON.parse(text) : undefined) as T };
}

async function say(userId: string, text: string, more: { sessionId?: string; model?: ModelSelection } = {}): Promise<RequestDto> {
  const created = await seam.call<{ requestId: string }>(userId, "POST", "/api/requests", { userId, text, ...more });
  expect(created.status).toBe(202);
  const read = async () => (await seam.call<RequestDto>(userId, "GET", `/api/requests/${created.json.requestId}`)).json;
  await until(async () => !["queued", "running"].includes((await read()).status), 20_000, `o fim do pedido "${text}"`);
  return read();
}

test("duas pessoas ligam o provedor, escolhem o padrao, conversam, apagam a chave e veem o erro proprio", async () => {
  pollute();
  const worker = await seam.startWorker({ http: true, vaultKeyring: keyring });
  // Depois de o worker subir tambem: nada do ambiente pode valer, nem o que ja estava carregado.
  pollute();
  const keys = { [OWNER]: "sk-or-dono-de-mentira-0123456789", [OTHER]: "sk-or-outra-de-mentira-9876543210" };
  const path = "/api/ai/default-model";
  const choice = { provider: AGENT_PROVIDER, model: AGENT_MODEL, effort: "low" };

  for (const userId of [OWNER, OTHER]) {
    // Sem chave: o seletor do modo modelo nao tem provedor (nenhuma chave do ambiente liga um), o padrao nao pode ser escolhido e a
    // conversa falha com o erro proprio.
    expect((await seam.call(userId, "GET", "/api/requests/model/options")).status).toBe(404);
    expect((await withSession(userId, "PUT", path, choice)).status).toBe(400);
    const before = await say(userId, "oi antes da chave");
    expect(before).toMatchObject({ status: "failed", errorCode: "model_key_missing" });
    // Sem chave nenhuma a mensagem leva a tela certa (#487).
    expect(before.message).toContain("Configurações → Provedores");

    expect((await withSession(userId, "PUT", `/api/ai/vault/${AGENT_PROVIDER}`, { value: keys[userId] })).status).toBe(202);
    await acceptKeys(worker);
    expect((await withSession<DefaultModelDto>(userId, "PUT", path, choice)).json).toEqual({ default: choice, status: "ready" });

    sent.length = 0;
    const done = await say(userId, "oi sem roteiro");
    expect(done).toMatchObject({ status: "completed", turns: [{ answeredBy: { provider: AGENT_PROVIDER, model: AGENT_MODEL } }] });
    expect(sent.length).toBeGreaterThan(0);
    // So a chave da propria pessoa sai, e nada do ambiente vai no pedido.
    expect(new Set(sent.map((request) => request.authorization))).toEqual(new Set([`Bearer ${keys[userId]}`]));
    expect(sent.map((request) => request.body).join("")).not.toContain(AMBIENT);
  }

  // Trocar o modelo numa conversa vale para ela e nao muda o padrao.
  const switched: ModelSelection = { provider: AGENT_PROVIDER, model: OTHER_MODEL, effort: "low" };
  const opened = await say(OTHER, "abre uma conversa sem roteiro");
  const changed = await say(OTHER, "agora noutro modelo sem roteiro", { sessionId: opened.requestId, model: switched });
  expect(changed.requestId).toBe(opened.requestId);
  expect([opened.turns?.at(-1)?.answeredBy?.model, changed.turns?.at(-1)?.answeredBy?.model]).toEqual([AGENT_MODEL, OTHER_MODEL]);
  expect((await withSession<DefaultModelDto>(OTHER, "GET", path)).json).toEqual({ default: choice, status: "ready" });

  expect((await withSession(OTHER, "DELETE", `/api/ai/vault/${AGENT_PROVIDER}`)).status).toBe(204);
  sent.length = 0;
  const failed = await say(OTHER, "oi sem a chave");

  expect(failed).toMatchObject({ status: "failed", errorCode: "model_key_missing" });
  expect(failed.message).toMatch(/^Falta a chave do provedor OpenRouter/);
  expect(sent).toEqual([]);
  expect((await withSession<DefaultModelDto>(OTHER, "GET", path)).json).toEqual({ default: choice, status: "missing_key" });
  // A chave de uma pessoa apagada nao toca a outra.
  expect((await say(OWNER, "oi de novo sem roteiro")).status).toBe("completed");
}, 90_000);
