import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentsStore, openAgentsDatabase, type ProviderSnapshot } from "@repo/agents/store";
import { CREDENTIAL_HEADER } from "@repo/contracts/access-key";
import type { DefaultModelDto, ProvidersDto, RouterModelDto } from "@repo/contracts/providers";
import { defaultModelSchema, providersSchema, routerModelSchema } from "@repo/contracts/schemas";
import { VAULT_KEY_NAMES, type VaultDto } from "@repo/contracts/vault";
import { SqliteVaultKeyStore } from "@repo/domain/persistence";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { sql } from "@repo/sqlite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApiTestApp, type ApiTestApp } from "../testing/create-api-test-app";

/** Os provedores de modelos (spec #434) pela API de verdade: o retrato que o worker publica, e as chaves no vault. */

const GATEWAY_KEY = "providers-routes-gateway-key-with-32-chars";
const PUBLIC_KEY = "v1:MCowBQYDK2VuAyEAAyyYy36V45jwQH_mttKxYcLiIrmbV2qMvkT0iTnyowQ";
const SECRET = "sk-sentinela-do-provedor-0123456789abcdef";

const SNAPSHOT: ProviderSnapshot[] = [
  { id: "groq", name: "Groq", defaultModel: "openai/gpt-oss-20b", models: [{ id: "openai/gpt-oss-20b", name: "GPT OSS 20B", efforts: ["low", "medium", "high"] }] },
  { id: "openai", name: "OpenAI", defaultModel: "gpt-6.2-sol", models: [{ id: "gpt-6.2-sol", name: "GPT-6.2 Sol", efforts: ["low", "medium", "high", "max"] }] },
];

let ctx: SqliteTestContext;
let app: ApiTestApp;
let dir: string;
let worker: AgentsStore;

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  dir = mkdtempSync(join(tmpdir(), "providers-routes-"));
  const agentsDatabasePath = join(dir, "agents.sqlite");
  // O lado do worker: quem publica o retrato.
  worker = new AgentsStore(openAgentsDatabase(agentsDatabasePath));
  app = await createApiTestApp(
    { API_DATABASE_PATH: ctx.path, VAULT_PUBLIC_KEY: PUBLIC_KEY },
    { agentsDatabasePath },
  );
}, 120_000);

beforeEach(async () => {
  await ctx.reset();
  await worker.database.execute(sql`DELETE FROM provider_catalog`);
});

afterAll(async () => {
  await app?.close();
  await worker?.database.close();
  await ctx?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

async function call(method: string, path: string, { userId = "ana", body, headers = {} }: { userId?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  const response = await fetch(`${app.url}${path}`, {
    method,
    headers: {
      "x-auth-gateway-key": GATEWAY_KEY,
      "x-auth-user-id": userId,
      [CREDENTIAL_HEADER]: "session",
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, text, json: text ? JSON.parse(text) : undefined };
}

const providers = async (userId = "ana") => (await call("GET", "/api/ai/providers", { userId })).json as ProvidersDto;
const save = (name: string, userId = "ana") => call("PUT", `/api/ai/vault/${name}`, { userId, body: { value: SECRET } });
const storedRows = async () => (await ctx.query("SELECT * FROM vault_keys")).rows;

/** O que o worker faz quando o provedor aceita a chave. */
async function accept(userId: string): Promise<void> {
  const store = new SqliteVaultKeyStore(ctx.database);
  for (const key of await store.claimDue({ now: new Date(), leaseUntil: new Date(Date.now() + 60_000), limit: 10 })) {
    if (key.userId === userId) await store.accept(key.id, new Date());
  }
}

describe("antes da primeira publicacao do retrato", () => {
  it("a rota diz que o catalogo ainda nao chegou, sem erro", async () => {
    const response = await call("GET", "/api/ai/providers");

    expect(response.status).toBe(200);
    expect(response.json).toEqual({ published: false, ready: true, providers: [] });
  });

  it("a chave de um provedor e recusada, e a de um servico continua sendo salva", async () => {
    expect((await save("groq")).status).toBe(404);
    expect((await save("openai")).status).toBe(202);
    expect(await storedRows()).toHaveLength(1);
  });
});

describe("com o retrato publicado", () => {
  beforeEach(() => worker.providerCatalog.publish(SNAPSHOT));

  it("a rota traz os provedores com os modelos, nenhum ligado", async () => {
    const listed = await providers();

    expect(providersSchema.parse(listed)).toEqual(listed);
    expect(listed).toEqual({
      published: true,
      ready: true,
      providers: SNAPSHOT.map((provider) => ({ ...provider, connected: false, current: null, candidate: null })),
    });
  });

  it("a chave de um provedor novo e salva, conferida e passa a ligar o provedor, so para a pessoa dela", async () => {
    const saved = await save("groq");

    expect(saved.status).toBe(202);
    expect(saved.json).toMatchObject({ name: "groq", current: null, candidate: { status: "checking", lastFour: "cdef" } });
    expect((await providers()).providers[0]).toMatchObject({ id: "groq", connected: false, candidate: { status: "checking" } });

    await accept("ana");

    const listed = await providers();
    expect(listed.providers[0]).toMatchObject({ id: "groq", connected: true, current: { status: "valid" }, candidate: null });
    expect((await providers("bia")).providers[0]).toMatchObject({ connected: false, current: null, candidate: null });
    expect(JSON.stringify(listed)).not.toContain("sentinela");
  });

  it("um nome fora do catalogo e recusado com 404, sem repetir o que veio", async () => {
    for (const name of ["azure", "openai-codex", "nenhum", SECRET]) {
      for (const method of ["PUT", "DELETE"]) {
        const response = await call(method, `/api/ai/vault/${name}`, method === "PUT" ? { body: { value: SECRET } } : {});
        expect(response.status, `${method} ${name}`).toBe(404);
        expect(response.text).not.toContain("sentinela");
      }
    }
    expect(await storedRows()).toEqual([]);
  });

  it("a lista do vault continua so com os servicos, mesmo com a chave de um provedor salva", async () => {
    await save("groq");

    const vault = (await call("GET", "/api/ai/vault")).json as VaultDto;

    expect(vault.keys.map((entry) => entry.name)).toEqual([...VAULT_KEY_NAMES]);
  });

  it("apagar a chave desliga o provedor, mesmo depois de ele sair do catalogo", async () => {
    await save("groq");
    await accept("ana");
    await worker.providerCatalog.publish([SNAPSHOT[1] as ProviderSnapshot]);

    expect((await call("DELETE", "/api/ai/vault/groq", { userId: "bia" })).status).toBe(404);
    expect((await save("groq")).status).toBe(404);
    expect((await call("DELETE", "/api/ai/vault/groq")).status).toBe(204);
    expect(await storedRows()).toEqual([]);
  });

  it("so a sessao entra", async () => {
    for (const headers of [{ [CREDENTIAL_HEADER]: "access-key" }, { [CREDENTIAL_HEADER]: "outra" }]) {
      expect((await call("GET", "/api/ai/providers", { headers })).status).toBe(403);
    }
    // A chave interna antiga e ignorada, nem recusada nem usada como identidade (#470): sem identidade, 401.
    expect((await call("GET", "/api/ai/providers", { headers: { "x-auth-gateway-key": "errada" } })).status).toBe(200);
    expect((await call("GET", "/api/ai/providers", { headers: { "x-auth-user-id": "", "x-auth-gateway-key": "errada" } })).status).toBe(401);
  });
});

describe("o modelo padrao da pessoa (spec #434, #479)", () => {
  const PATH = "/api/ai/default-model";
  const GROQ = { provider: "groq", model: "openai/gpt-oss-20b", effort: "low" } as const;
  const OPENAI = { provider: "openai", model: "gpt-6.2-sol", effort: "max" } as const;
  const read = async (userId = "ana") => (await call("GET", PATH, { userId })).json as DefaultModelDto;
  const choose = (body: unknown, userId = "ana") => call("PUT", PATH, { userId, body });
  const connect = async (name: string, userId = "ana") => {
    await save(name, userId);
    await accept(userId);
  };

  beforeEach(() => worker.providerCatalog.publish(SNAPSHOT));

  it("sem chave nenhuma nao ha padrao", async () => {
    const listed = await read();

    expect(defaultModelSchema.parse(listed)).toEqual(listed);
    expect(listed).toEqual({ default: null, status: "unset" });
  });

  it("o primeiro provedor ligado vira o padrao, e a pessoa o troca; a outra pessoa nao muda", async () => {
    await connect("groq");
    expect(await read()).toEqual({ default: { provider: "groq", model: "openai/gpt-oss-20b", effort: "medium" }, status: "ready" });
    await connect("openai");
    expect((await read()).default?.provider).toBe("groq");

    const saved = await choose(OPENAI);

    expect(saved.status).toBe(200);
    expect(saved.json).toEqual({ default: OPENAI, status: "ready" });
    expect(await read()).toEqual({ default: OPENAI, status: "ready" });
    expect(await read("bia")).toEqual({ default: null, status: "unset" });
  });

  it("recusa provedor sem chave, modelo fora do catalogo e esforco que o modelo nao tem, sem gravar", async () => {
    await connect("groq");
    const before = await read();
    const cases: [unknown, string | undefined][] = [
      [OPENAI, "model_key_missing"],
      [{ ...GROQ, model: "nao-existe" }, "model_retired"],
      [{ provider: "claude_code", model: "default", effort: "low" }, "model_retired"],
      [{ ...GROQ, effort: "max" }, "invalid_input"],
      [{ ...GROQ, sobra: 1 }, undefined],
      [{ provider: "groq" }, undefined],
    ];

    for (const [body, code] of cases) {
      const response = await choose(body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(response.json.code, JSON.stringify(body)).toBe(code);
    }
    expect(await read()).toEqual(before);
  });

  it("apagada a chave do padrao, ele continua gravado e o estado diz que falta a chave", async () => {
    await connect("groq");
    await connect("openai");
    await choose(GROQ);
    await call("DELETE", "/api/ai/vault/groq");

    expect(await read()).toEqual({ default: GROQ, status: "missing_key" });
  });

  it("um modelo que saiu do catalogo aparece marcado", async () => {
    await connect("groq");
    await choose(GROQ);
    await worker.providerCatalog.publish([SNAPSHOT[1] as ProviderSnapshot]);

    expect(await read()).toEqual({ default: GROQ, status: "retired" });
  });

  it("so a sessao entra", async () => {
    for (const method of ["GET", "PUT"]) {
      const response = await call(method, PATH, { headers: { [CREDENTIAL_HEADER]: "access-key" }, ...(method === "PUT" ? { body: GROQ } : {}) });
      expect(response.status, method).toBe(403);
    }
  });
});

describe("o modelo do roteador da pessoa (spec #434, #481)", () => {
  const PATH = "/api/ai/router-model";
  const CHOICE = { provider: "openrouter", model: "deepseek/deepseek-v4-flash" } as const;
  const WITH_OPENROUTER: ProviderSnapshot[] = [
    ...SNAPSHOT,
    { id: "openrouter", name: "OpenRouter", defaultModel: CHOICE.model, models: [{ id: CHOICE.model, name: "DeepSeek V4 Flash", efforts: [] }] },
  ];
  const read = async (userId = "ana") => (await call("GET", PATH, { userId })).json as RouterModelDto;
  const choose = (body: unknown, userId = "ana") => call("PUT", PATH, { userId, body });
  const connect = async (name: string, userId = "ana") => {
    await save(name, userId);
    await accept(userId);
  };
  const empty = { model: null, status: "app", providers: ["openrouter"] };

  beforeEach(() => worker.providerCatalog.publish(WITH_OPENROUTER));

  it("sem escolha vale o do app", async () => {
    const listed = await read();

    expect(routerModelSchema.parse(listed)).toEqual(listed);
    expect(listed).toEqual(empty);
  });

  it("grava, le e limpa, so para a pessoa dela e sem mexer no modelo padrao", async () => {
    await connect("openrouter");
    const before = (await call("GET", "/api/ai/default-model")).json;

    const saved = await choose(CHOICE);

    expect(saved.status).toBe(200);
    expect(saved.json).toEqual({ ...empty, model: CHOICE, status: "ready" });
    expect(await read()).toEqual(saved.json);
    expect(await read("bia")).toEqual(empty);
    expect((await call("GET", "/api/ai/default-model")).json).toEqual(before);

    const cleared = await call("DELETE", PATH);

    expect(cleared.status).toBe(200);
    expect(cleared.json).toEqual(empty);
    expect(await read()).toEqual(empty);
  });

  it("recusa o provedor que nao garante a privacidade, o sem chave e o modelo fora do catalogo, sem gravar", async () => {
    await connect("groq");
    const cases: [unknown, string | undefined][] = [
      [{ provider: "groq", model: "openai/gpt-oss-20b" }, "model_privacy_unsupported"],
      [CHOICE, "model_key_missing"],
      [{ ...CHOICE, effort: "low" }, undefined],
      [{ provider: "openrouter" }, undefined],
    ];
    for (const [body, code] of cases) {
      const response = await choose(body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(response.json.code, JSON.stringify(body)).toBe(code);
    }
    expect((await choose(cases[0]?.[0])).json.error).toMatch(/Groq.*OpenRouter/);
    await connect("openrouter");
    expect((await choose({ ...CHOICE, model: "nao-existe" })).json.code).toBe("model_retired");
    expect(await read()).toEqual(empty);
  });

  it("apagada a chave, a escolha continua gravada e o estado diz que falta a chave", async () => {
    await connect("openrouter");
    await choose(CHOICE);
    await call("DELETE", "/api/ai/vault/openrouter");

    expect(await read()).toEqual({ ...empty, model: CHOICE, status: "missing_key" });
  });

  it("antes da primeira publicacao do catalogo nao grava", async () => {
    await worker.database.execute(sql`DELETE FROM provider_catalog`);

    expect((await choose(CHOICE)).status).toBe(503);
  });

  it("so a sessao entra", async () => {
    for (const method of ["GET", "PUT", "DELETE"]) {
      const response = await call(method, PATH, { headers: { [CREDENTIAL_HEADER]: "access-key" }, ...(method === "PUT" ? { body: CHOICE } : {}) });
      expect(response.status, method).toBe(403);
    }
  });
});
