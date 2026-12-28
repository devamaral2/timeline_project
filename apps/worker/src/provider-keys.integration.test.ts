import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkProviderKey } from "@repo/agents";
import { AgentsStore, openAgentsDatabase } from "@repo/agents/store";
import { SqliteCustomProviderStore, SqliteVaultKeyStore } from "@repo/domain/persistence";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { generateVaultKeyPair } from "@repo/vault/keygen";
import { loadVaultKeyring } from "@repo/vault/open";
import { loadVaultPublicKey, sealSecret } from "@repo/vault/seal";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createPersonKeyCheck } from "./agents/model-choice/person-models";
import { createProviderCatalogFeature } from "./agents/provider-catalog/provider-catalog";
import { createHttpKeyChecker } from "./domain/vault-key-check/key-checker";
import { checkDueVaultKeys } from "./domain/vault-key-check/vault-key-check";

/**
 * Uma chave de provedor novo de ponta a ponta no worker (spec #434): o retrato publicado, a linha cifrada como a API a grava
 * e a conferencia como o `main.ts` a monta, com um provedor de mentira no lugar da rede.
 */

const SECRET = "gsk-sentinela-do-provedor-0123456789";
const pair = generateVaultKeyPair(1);

let ctx: SqliteTestContext;
let dir: string;
let agents: AgentsStore;
const logs: string[] = [];
const logger = { warn: (message: string) => logs.push(message), error: (message: string) => logs.push(message) };

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  dir = mkdtempSync(join(tmpdir(), "provider-keys-"));
  agents = new AgentsStore(openAgentsDatabase(join(dir, "agents.sqlite")));
}, 30_000);

afterEach(() => vi.unstubAllGlobals());

afterAll(async () => {
  await agents?.database.close();
  await ctx?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe("os provedores no worker", () => {
  it("a subida publica o retrato", async () => {
    expect(await agents.providerCatalog.read()).toBeUndefined();

    await createProviderCatalogFeature({ store: agents, logger }).start();

    const published = await agents.providerCatalog.read();
    expect(published?.map((provider) => provider.id)).toContain("groq");
    expect(published?.map((provider) => provider.id)).not.toContain("azure");
  });

  it("uma publicacao que falha nao derruba o worker e deixa o retrato anterior", async () => {
    const failing = createProviderCatalogFeature({
      store: agents,
      logger,
      snapshot: async () => {
        throw new Error("pi nao carregou");
      },
    });

    await expect(Promise.resolve(failing.start())).resolves.toBeUndefined();

    expect(logs.at(-1)).toContain("pi nao carregou");
    expect(await agents.providerCatalog.read()).not.toBeUndefined();
  });

  it.each([
    ["aceita", 200, "current", "valid"],
    ["recusa", 401, "candidate", "rejected"],
  ])("a chave que o provedor %s", async (_case, status, slot, expected) => {
    const store = new SqliteVaultKeyStore(ctx.db);
    const now = new Date();
    await ctx.reset();
    await store.saveCandidate({
      userId: "ana",
      name: "groq",
      sealed: sealSecret(loadVaultPublicKey(pair.publicKey), { userId: "ana", name: "groq" }, SECRET),
      lastFour: "6789",
      now,
      limit: { max: 10, windowMs: 3_600_000 },
    });
    const sent: { url: string; authorization: string | null }[] = [];
    vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
      const request = new Request(input, init);
      sent.push({ url: request.url, authorization: request.headers.get("authorization") });
      return new Response("{}", { status, headers: { "content-type": "application/json" } });
    });

    await checkDueVaultKeys({
      store,
      keyring: loadVaultKeyring(pair.privateKey),
      checker: createHttpKeyChecker({ providers: createPersonKeyCheck(ctx.database) }),
      logger,
      clock: () => now,
    });

    expect(sent).toEqual([{ url: "https://api.groq.com/openai/v1/chat/completions", authorization: `Bearer ${SECRET}` }]);
    expect(await store.list("ana")).toMatchObject([{ name: "groq", slot, status: expected }]);
    expect(logs.join("\n")).not.toContain("sentinela");
  });

  it("a chave de uma API personalizada so vai ao endereco que a propria dona cadastrou, e em conexao guardada", async () => {
    const id = "custom-tadeu-0123456789ab";
    const store = new SqliteVaultKeyStore(ctx.db);
    const custom = new SqliteCustomProviderStore(ctx.db);
    const config = { api: "openai-completions", authHeader: true, models: [{ id: "meta-muse-glimmer", name: "Meta Muse Glimmer", reasoning: false, images: false, contextWindow: 128_000, maxTokens: 16_384 }] } as const;
    const now = new Date();
    await ctx.reset();
    await custom.create("ana", { id, name: "Tadeu", baseUrl: "https://models.exemplo.com/v1", ...config, models: [...config.models] }, 20);
    // A Bia tem uma chave com o mesmo nome, uma linha que so existe se alguem mexer no banco: sem o cadastro dela, nao vai a lugar nenhum.
    for (const [userId, value] of [["ana", SECRET], ["bia", `${SECRET}-bia`]] as const) {
      await store.saveCandidate({
        userId, name: userId === "ana" ? id : "groq", sealed: sealSecret(loadVaultPublicKey(pair.publicKey), { userId, name: id }, value), lastFour: "6789", now, limit: { max: 10, windowMs: 3_600_000 },
      });
    }
    await ctx.query("UPDATE vault_keys SET name = $1 WHERE user_id = 'bia'", [id]);
    const global = vi.fn();
    vi.stubGlobal("fetch", global);
    const sent: { url: string; authorization: string | null }[] = [];
    const service: typeof globalThis.fetch = async (input, init) => {
      const request = new Request(input, init);
      sent.push({ url: request.url, authorization: request.headers.get("authorization") });
      const chunk = { id: "c", object: "chat.completion.chunk", choices: [{ index: 0, delta: { role: "assistant", content: "ok" }, finish_reason: "length" }] };
      return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { status: 200, headers: { "content-type": "text/event-stream" } });
    };

    await checkDueVaultKeys({
      store,
      keyring: loadVaultKeyring(pair.privateKey),
      checker: createHttpKeyChecker({ providers: createPersonKeyCheck(ctx.database, (name, value, options) => checkProviderKey(name, value, { ...options, fetch: service })) }),
      logger,
      clock: () => now,
    });

    expect(sent).toEqual([{ url: "https://models.exemplo.com/v1/chat/completions", authorization: `Bearer ${SECRET}` }]);
    expect(global).not.toHaveBeenCalled();
    expect(await store.list("ana")).toMatchObject([{ name: id, slot: "current", status: "valid" }]);
    expect(await store.list("bia")).toMatchObject([{ name: id, slot: "candidate", status: "checking" }]);
  });
});
