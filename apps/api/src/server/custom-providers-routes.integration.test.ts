import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentsStore, openAgentsDatabase, type ProviderSnapshot } from "@repo/agents/store";
import { CUSTOM_PROVIDER_ERROR_MESSAGES, type CustomProviderDto, type CustomProvidersDto, MAX_CUSTOM_PROVIDERS } from "@repo/contracts";
import { customProviderSchema, customProvidersSchema } from "@repo/contracts/schemas";
import { SqliteVaultKeyStore } from "@repo/domain/persistence";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { sql } from "@repo/sqlite";
import { loadVaultPublicKey } from "@repo/vault/seal";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { NotFoundError } from "../common/http-errors";
import { VaultKeysUseCase } from "../features/vault-keys/vault-keys.usecase";
import { as } from "../testing/auth-badges";
import { type ApiTestApp, createApiTestApp } from "../testing/create-api-test-app";

/** Os outros provedores da pessoa (ADR 0098) pela API de verdade, sem chave do Composio nenhuma. */

const PUBLIC_KEY = "v1:MCowBQYDK2VuAyEAAyyYy36V45jwQH_mttKxYcLiIrmbV2qMvkT0iTnyowQ";
const SECRET = "sk-sentinela-do-provedor-0123456789abcdef";
const PATH = "/api/ai/custom-providers";
const INPUT = { name: "Exemplo Models", baseUrl: "https://models.example.com/v1/", models: [{ id: "meta-muse-glimmer", name: "Meta Muse Glimmer" }] };
const GROQ: ProviderSnapshot = { id: "groq", name: "Groq", defaultModel: "oss", models: [{ id: "oss", name: "OSS", efforts: [] }] };

let ctx: SqliteTestContext;
let app: ApiTestApp;
let dir: string;
let worker: AgentsStore;

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  dir = mkdtempSync(join(tmpdir(), "custom-providers-"));
  const agentsDatabasePath = join(dir, "agents.sqlite");
  worker = new AgentsStore(openAgentsDatabase(agentsDatabasePath));
  app = await createApiTestApp({ API_DATABASE_PATH: ctx.path, VAULT_PUBLIC_KEY: PUBLIC_KEY }, { agentsDatabasePath });
}, 120_000);

beforeEach(async () => {
  await ctx.reset();
  await worker.database.execute(sql`DELETE FROM provider_catalog`);
  await worker.providerCatalog.publish([GROQ]);
});

afterAll(async () => {
  await app?.close();
  await worker?.database.close();
  await ctx?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

async function call(method: string, path: string, body?: unknown, userId = "ana", headers: Record<string, string> = as(userId)) {
  const response = await fetch(`${app.url}${path}`, {
    method,
    headers: { ...headers, "idempotency-key": randomUUID(), ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, text, json: text ? JSON.parse(text) : undefined };
}

const list = async (userId = "ana") => (await call("GET", PATH, undefined, userId)).json as CustomProvidersDto;
const create = async (changes: object = {}, userId = "ana") => (await call("POST", PATH, { ...INPUT, ...changes }, userId)).json as CustomProviderDto;

/** Salva a chave e faz o que o worker faz quando o provedor a aceita. */
async function connect(id: string, userId = "ana"): Promise<void> {
  expect((await call("PUT", `/api/ai/vault/${id}`, { value: SECRET }, userId)).status).toBe(202);
  const store = new SqliteVaultKeyStore(ctx.database);
  for (const key of await store.claimDue({ now: new Date(), leaseUntil: new Date(Date.now() + 60_000), limit: 10 })) await store.accept(key.id, new Date());
}

describe("os outros provedores da pessoa", () => {
  it("do endereco a escolha no chat: criado, ligado pela chave, no seletor e como padrao, so para quem o criou", async () => {
    const created = await call("POST", PATH, INPUT);
    expect(created.status).toBe(201);
    const provider = customProviderSchema.parse(created.json);
    expect(provider).toMatchObject({ name: "Exemplo Models", baseUrl: "https://models.example.com/v1", models: INPUT.models, connected: false, current: null, candidate: null });

    await connect(provider.id);

    const listed = await list();
    expect(customProvidersSchema.parse(listed)).toEqual(listed);
    expect(listed).toMatchObject({ ready: true, providers: [{ id: provider.id, connected: true, current: { status: "valid", lastFour: "cdef" } }] });
    const selection = { provider: provider.id, model: "meta-muse-glimmer", effort: "medium" };
    expect((await call("GET", "/api/ai/default-model")).json).toEqual({ default: selection, status: "ready" });
    const options = await call("GET", "/api/requests/model/options");
    expect(options.json.default).toEqual(selection);
    expect(options.text).toContain("Exemplo Models");
    expect(options.text).not.toContain("models.example.com");
    expect((await call("POST", "/api/requests", { userId: "ana", text: "oi", model: selection })).status).toBe(202);

    // A outra pessoa nao o ve, nao o muda, nao salva chave nele nem o usa.
    expect((await list("bia")).providers).toEqual([]);
    expect((await call("PUT", `${PATH}/${provider.id}`, { name: "Meu", models: INPUT.models }, "bia")).status).toBe(404);
    expect((await call("DELETE", `${PATH}/${provider.id}`, undefined, "bia")).status).toBe(404);
    expect((await call("PUT", `/api/ai/vault/${provider.id}`, { value: SECRET }, "bia")).status).toBe(404);
    const stolen = await call("POST", "/api/requests", { userId: "bia", text: "oi", model: selection }, "bia");
    expect(stolen).toMatchObject({ status: 400, json: { code: "model_retired", error: "Este provedor foi removido de Conexões." } });
    expect((await call("PUT", "/api/ai/default-model", selection, "bia")).status).toBe(400);
    expect(await list()).toEqual(listed);
  });

  it("nao depende do catalogo publicado: a chave de um provedor seu e salva antes dele", async () => {
    await worker.database.execute(sql`DELETE FROM provider_catalog`);
    const { id } = await create();
    await connect(id);
    expect((await list()).providers).toMatchObject([{ id, connected: true }]);
  });

  it("troca o nome e os modelos, com a chave valendo, e recusa trocar o endereco", async () => {
    const { id } = await create();
    await connect(id);
    // Ler o padrao e o que o grava para quem ainda nao tem um.
    expect((await call("GET", "/api/ai/default-model")).json.status).toBe("ready");
    const changed = await call("PUT", `${PATH}/${id}`, { name: "Outro nome", models: [{ id: "novo" }] });
    expect(changed).toMatchObject({ status: 200, json: { name: "Outro nome", baseUrl: "https://models.example.com/v1", models: [{ id: "novo", name: "novo" }], connected: true } });
    expect((await call("PUT", `${PATH}/${id}`, { name: "x", models: [{ id: "novo" }], baseUrl: "https://outro.example.com" })).status).toBe(400);
    expect((await call("GET", "/api/ai/default-model")).json.status).toBe("retired");
  });

  it("remover apaga a chave junto e nao troca o padrao em silencio", async () => {
    const { id } = await create();
    await connect(id);
    expect((await call("GET", "/api/ai/default-model")).json.status).toBe("ready");
    expect((await call("DELETE", `${PATH}/${id}`)).status).toBe(204);
    expect((await list()).providers).toEqual([]);
    expect((await ctx.query("SELECT * FROM vault_keys")).rows).toEqual([]);
    expect((await call("GET", "/api/ai/default-model")).json).toMatchObject({ default: { provider: id }, status: "retired" });
    expect((await call("DELETE", `${PATH}/${id}`)).status).toBe(404);
  });

  it("a chave que chega depois de o provedor ser removido e recusada como a de um nome que nao existe", async () => {
    const { id } = await create();
    // A conferencia do nome leu a lista antes da remocao: so a transacao que grava a chave ve que ele ja saiu.
    const vault = new VaultKeysUseCase(new SqliteVaultKeyStore(ctx.database), loadVaultPublicKey(PUBLIC_KEY), async () => [id]);
    expect((await call("DELETE", `${PATH}/${id}`)).status).toBe(204);
    await expect(vault.save("ana", id, { value: SECRET })).rejects.toBeInstanceOf(NotFoundError);
    expect((await ctx.query("SELECT * FROM vault_keys")).rows).toEqual([]);
  });

  it("recusa o que nao serve, sem repetir o que veio", async () => {
    for (const baseUrl of ["http://models.example.com/v1", "https://localhost/v1", "https://169.254.169.254/", "https://braid-auth.braid.svc.cluster.local", "https://ana:x@models.example.com"]) {
      expect(await call("POST", PATH, { ...INPUT, baseUrl }), baseUrl).toMatchObject({ status: 400, json: { code: "custom_provider_address_invalid", error: CUSTOM_PROVIDER_ERROR_MESSAGES.custom_provider_address_invalid } });
    }
    for (const body of [undefined, {}, { ...INPUT, apiKey: SECRET }, { ...INPUT, models: [] }, { ...INPUT, models: [{ id: "com espaco" }] }, { ...INPUT, name: " " }]) {
      const refused = await call("POST", PATH, body);
      expect(refused.status).toBe(400);
      expect(refused.text).not.toContain("sentinela");
    }
    await create();
    expect(await call("POST", PATH, { ...INPUT, name: "EXEMPLO models" })).toMatchObject({ status: 409, json: { code: "custom_provider_name_taken" } });
    for (let index = 1; index < MAX_CUSTOM_PROVIDERS; index += 1) await create({ name: `P${index}` });
    expect(await call("POST", PATH, { ...INPUT, name: "Mais um" })).toMatchObject({ status: 409, json: { code: "custom_provider_limit_reached" } });
  });

  it("so a sessao entra", async () => {
    expect((await call("GET", PATH, undefined, "ana", as("ana", { credential: "access-key" }))).status).toBe(403);
    expect((await call("POST", PATH, INPUT, "ana", as("ana", { credential: "access-key" }))).status).toBe(403);
  });
});
