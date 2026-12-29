import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentsStore, openAgentsDatabase } from "@repo/agents/store";
import type { ModelOptionsDto } from "@repo/contracts";
import { type CustomProviderDto, isCustomProviderId, MAX_CUSTOM_PROVIDERS, type ProvidersDto } from "@repo/contracts/providers";
import { customProviderSchema, providersSchema } from "@repo/contracts/schemas";
import { SqliteVaultKeyStore } from "@repo/domain/persistence";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { loadVaultPublicKey } from "@repo/vault/seal";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { NotFoundError } from "../common/http-errors";
import { VaultKeysUseCase } from "../features/vault-keys/vault-keys.usecase";
import { as } from "../testing/auth-badges";
import { type ApiTestApp, createApiTestApp } from "../testing/create-api-test-app";

/** As APIs personalizadas (ADR 0098) pela API de verdade: o cadastro, a chave no vault com o id dele e quem mais as ve. */

const PUBLIC_KEY = "v1:MCowBQYDK2VuAyEAAyyYy36V45jwQH_mttKxYcLiIrmbV2qMvkT0iTnyowQ";
const SECRET = "chave-sentinela-do-tadeu-0123456789abcdef";
const PATH = "/api/ai/custom-providers";
/** O provedor do pedido do dono, como o `models.json` do pi o descreve. */
const TADEU = {
  name: "Tadeu Models", baseUrl: "https://models.exemplo.com/v1/", api: "openai-completions", authHeader: true,
  models: [{ id: "meta-muse-glimmer", name: "Meta Muse Glimmer" }],
};

let ctx: SqliteTestContext;
let app: ApiTestApp;
let dir: string;
let worker: AgentsStore;

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  dir = mkdtempSync(join(tmpdir(), "custom-providers-"));
  const agentsDatabasePath = join(dir, "agents.sqlite");
  worker = new AgentsStore(openAgentsDatabase(agentsDatabasePath));
  await worker.providerCatalog.publish([{ id: "groq", name: "Groq", defaultModel: "m", models: [{ id: "m", name: "M", efforts: [] }] }]);
  app = await createApiTestApp({ API_DATABASE_PATH: ctx.path, VAULT_PUBLIC_KEY: PUBLIC_KEY }, { agentsDatabasePath });
}, 120_000);

beforeEach(() => ctx.reset());

afterAll(async () => {
  await app?.close();
  await worker?.database.close();
  await ctx?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

async function call(method: string, path: string, body?: unknown, { userId = "ana", headers = as(userId) }: { userId?: string; headers?: Record<string, string> } = {}) {
  const response = await fetch(`${app.url}${path}`, {
    method,
    headers: { ...headers, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, text, json: text ? JSON.parse(text) : undefined };
}

const create = async (body: unknown = TADEU, userId = "ana") => (await call("POST", PATH, body, { userId })).json as CustomProviderDto;
const listed = async (userId = "ana") => ((await call("GET", "/api/ai/providers", undefined, { userId })).json as ProvidersDto).providers;
const saveKey = (id: string, userId = "ana") => call("PUT", `/api/ai/vault/${id}`, { value: SECRET }, { userId });
const rows = async (table: string) => (await ctx.query(`SELECT * FROM ${table}`)).rows;

/** O que o worker faz quando o servico aceita a chave. */
async function accept(): Promise<void> {
  const store = new SqliteVaultKeyStore(ctx.database);
  for (const key of await store.claimDue({ now: new Date(), leaseUntil: new Date(Date.now() + 60_000), limit: 10 })) await store.accept(key.id, new Date());
}

describe("cadastrar uma API personalizada", () => {
  it("grava o cadastro, entra na lista da pessoa e aceita a chave com o id dela", async () => {
    const response = await call("POST", PATH, TADEU);

    expect(response.status).toBe(201);
    const saved = response.json as CustomProviderDto;
    expect(customProviderSchema.parse(saved)).toEqual(saved);
    expect(saved.id).toMatch(/^custom-tadeu-models-[0-9a-f]{12}$/);
    const model = { id: "meta-muse-glimmer", name: "Meta Muse Glimmer", reasoning: false, images: false, contextWindow: 128_000, maxTokens: 16_384 };
    const config = { baseUrl: "https://models.exemplo.com/v1", api: "openai-completions", authHeader: true, models: [model] };
    expect(saved).toEqual({ id: saved.id, name: "Tadeu Models", ...config });

    expect((await saveKey(saved.id)).status).toBe(202);
    await accept();
    const all = await call("GET", "/api/ai/providers");
    expect(providersSchema.parse(all.json)).toEqual(all.json);
    expect((all.json as ProvidersDto).providers).toEqual([
      expect.objectContaining({ id: "groq", connected: false }),
      {
        id: saved.id, name: "Tadeu Models", defaultModel: model.id, models: [{ id: model.id, name: model.name, efforts: [] }], connected: true,
        current: expect.objectContaining({ status: "valid", lastFour: "cdef" }), candidate: null, custom: config,
      },
    ]);
    expect((await listed())[0]).not.toHaveProperty("custom");
    expect(all.text).not.toContain("sentinela");
    expect(JSON.stringify(await rows("custom_providers"))).not.toContain("sentinela");
  });

  it("ligada, ela e o padrao, esta no seletor do chat e nao serve ao Roteador", async () => {
    const { id } = await create();
    await saveKey(id);
    await accept();

    expect((await call("GET", "/api/ai/default-model")).json).toEqual({ default: { provider: id, model: "meta-muse-glimmer", effort: "medium" }, status: "ready" });
    expect(((await call("GET", "/api/requests/model/options")).json as ModelOptionsDto).companies).toEqual([
      { id, name: "Tadeu Models", models: [expect.objectContaining({ name: "Meta Muse Glimmer", connections: [expect.objectContaining({ provider: id, name: "Tadeu Models", model: "meta-muse-glimmer" })] })] },
    ]);
    const choice = { provider: id, model: "meta-muse-glimmer" };
    expect((await call("POST", "/api/requests/model", { userId: "ana", text: "oi", clientMessageId: "11111111-1111-4111-8111-111111111111", model: { ...choice, effort: "medium" } })).status).toBe(202);
    expect((await call("PUT", "/api/ai/router-model", choice)).json.code).toBe("model_privacy_unsupported");
  });

  it.each([
    ["http", { baseUrl: "http://models.exemplo.com/v1" }, "custom_provider_url"],
    ["um servico de dentro", { baseUrl: "https://auth.braid.svc.cluster.local" }, "custom_provider_url"],
    ["um IP", { baseUrl: "https://169.254.169.254/latest" }, "custom_provider_url"],
    ["a chave no endereco", { baseUrl: "https://models.exemplo.com/v1?key=abc" }, "custom_provider_url"],
    ["sem modelos", { models: [] }, undefined],
    ["a chave no corpo", { apiKey: SECRET }, undefined],
    ["cabecalhos livres", { headers: { authorization: SECRET } }, undefined],
    ["a chave no nome", { name: "sk-proj-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGH" }, "sensitive_data"],
    ["a chave no id do modelo", { models: [{ id: "sk-proj-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGH" }] }, "sensitive_data"],
  ])("recusa %s, sem gravar e sem repetir a chave", async (_what, changes, code) => {
    const response = await call("POST", PATH, { ...TADEU, ...changes });

    expect(response.status).toBe(400);
    expect(response.json.code).toBe(code);
    expect(response.text).not.toMatch(/sentinela|abcdefghij/);
    expect(await rows("custom_providers")).toEqual([]);
  });

  it("um nome sem letra latina tambem vira id, e o acento sai", async () => {
    expect((await create({ ...TADEU, name: "模型" })).id).toMatch(/^custom-[0-9a-f]{12}$/);
    expect((await create({ ...TADEU, name: "API do João!" })).id).toMatch(/^custom-api-do-joao-[0-9a-f]{12}$/);
    const long = await create({ ...TADEU, name: "a".repeat(60) });
    expect(long.id.length).toBeLessThanOrEqual(64);
    expect(isCustomProviderId(long.id)).toBe(true);
  });

  it("para no limite da pessoa, sem contar as dos outros", async () => {
    await create(TADEU, "bia");
    for (let index = 0; index < MAX_CUSTOM_PROVIDERS; index += 1) expect(isCustomProviderId((await create()).id)).toBe(true);

    expect(await call("POST", PATH, TADEU)).toMatchObject({ status: 409, json: { code: "custom_provider_limit" } });
  });
});

describe("mudar e remover", () => {
  const change = { name: "Tadeu 2", api: "anthropic-messages", models: [{ id: "outro", reasoning: true, contextWindow: 32_000, maxTokens: 2_000 }] };

  it("troca tudo menos o endereco, e a chave continua valendo", async () => {
    const { id } = await create();
    await saveKey(id);
    await accept();

    const saved = await call("PUT", `${PATH}/${id}`, change);

    expect(saved.status).toBe(200);
    expect(saved.json).toMatchObject({ id, name: "Tadeu 2", baseUrl: "https://models.exemplo.com/v1", api: "anthropic-messages", authHeader: false, models: [{ id: "outro", name: "outro", reasoning: true }] });
    expect((await listed()).find((provider) => provider.id === id)).toMatchObject({ connected: true, defaultModel: "outro", models: [{ id: "outro", efforts: ["none", "minimal", "low", "medium", "high"] }] });
    expect((await call("PUT", `${PATH}/${id}`, { ...change, baseUrl: "https://outro.exemplo.com" })).status).toBe(400);
  });

  it("remover apaga a chave junto", async () => {
    const { id } = await create();
    await saveKey(id);
    await saveKey("groq");

    expect((await call("DELETE", `${PATH}/${id}`)).status).toBe(204);

    expect(await rows("custom_providers")).toEqual([]);
    expect((await rows("vault_keys")).map((row) => (row as { name: string }).name)).toEqual(["groq"]);
    expect((await call("DELETE", `${PATH}/${id}`)).status).toBe(404);
    expect((await saveKey(id)).status).toBe(404);
  });

  it("a chave que chega depois de a API ser removida e recusada como a de um nome que nao existe", async () => {
    const { id } = await create();
    // A conferencia do nome leu a lista antes da remocao: so a transacao que grava a chave ve que ela ja saiu.
    const vault = new VaultKeysUseCase(new SqliteVaultKeyStore(ctx.database), loadVaultPublicKey(PUBLIC_KEY), async () => [id]);
    expect((await call("DELETE", `${PATH}/${id}`)).status).toBe(204);

    await expect(vault.save("ana", id, { value: SECRET })).rejects.toBeInstanceOf(NotFoundError);
    expect(await rows("vault_keys")).toEqual([]);
  });

  it("para outra pessoa ela nao existe: nem na lista, nem para a chave, nem numa conversa", async () => {
    const { id } = await create();

    expect((await listed("bia")).map((provider) => provider.id)).toEqual(["groq"]);
    for (const attempt of [
      await call("PUT", `${PATH}/${id}`, change, { userId: "bia" }),
      await call("DELETE", `${PATH}/${id}`, undefined, { userId: "bia" }),
      await saveKey(id, "bia"),
      await call("DELETE", `/api/ai/vault/${id}`, undefined, { userId: "bia" }),
    ]) expect(attempt.status).toBe(404);
    const model = { provider: id, model: "meta-muse-glimmer", effort: "medium" };
    expect((await call("PUT", "/api/ai/default-model", model, { userId: "bia" })).json.code).toBe("model_retired");
    expect((await call("POST", "/api/requests/model", { userId: "bia", text: "oi", clientMessageId: "22222222-2222-4222-8222-222222222222", model }, { userId: "bia" })).json.code).toBe("model_retired");
    expect((await listed()).map((provider) => provider.name)).toContain("Tadeu Models");
  });

  it("so a sessao entra", async () => {
    const { id } = await create();
    const headers = as("ana", { credential: "access-key" });
    for (const [method, path, body] of [["POST", PATH, TADEU], ["PUT", `${PATH}/${id}`, change], ["DELETE", `${PATH}/${id}`, undefined]] as const) {
      expect((await call(method, path, body, { headers })).status, method).toBe(403);
    }
  });
});
