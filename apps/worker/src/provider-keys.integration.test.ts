import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkProviderKey } from "@repo/agents";
import { AgentsStore, openAgentsDatabase } from "@repo/agents/store";
import { addCustomProvider } from "@repo/domain";
import { SqliteCustomProviderStore, SqliteVaultKeyStore } from "@repo/domain/persistence";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { sql } from "@repo/sqlite";
import { generateVaultKeyPair } from "@repo/vault/keygen";
import { loadVaultKeyring } from "@repo/vault/open";
import { loadVaultPublicKey, sealSecret } from "@repo/vault/seal";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { modelStateSources } from "./agents/model-choice/person-models";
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
      checker: createHttpKeyChecker({ providers: (name, value) => checkProviderKey(name, value) }),
      logger,
      clock: () => now,
    });

    expect(sent).toEqual([{ url: "https://api.groq.com/openai/v1/chat/completions", authorization: `Bearer ${SECRET}` }]);
    expect(await store.list("ana")).toMatchObject([{ name: "groq", slot, status: expected }]);
    expect(logs.join("\n")).not.toContain("sentinela");
  });

  it("a chave de um provedor que a pessoa acrescentou vai so ao endereco dela, e a de outra pessoa com o mesmo nome nao sai", async () => {
    const store = new SqliteVaultKeyStore(ctx.db);
    const now = new Date();
    await ctx.reset();
    const custom = await addCustomProvider(new SqliteCustomProviderStore(ctx.database), "ana", { name: "Exemplo", baseUrl: "https://models.example.com/v1", models: [{ id: "glimmer" }] });
    for (const userId of ["ana", "bia"]) {
      const sealed = sealSecret(loadVaultPublicKey(pair.publicKey), { userId, name: custom.id }, SECRET);
      // O vault recusa a chave da Bia num provedor que nao e dela: a linha dela so existe se alguem mexer no banco.
      const name = userId === "ana" ? custom.id : "groq";
      await store.saveCandidate({ userId, name, sealed, lastFour: null, now, limit: { max: 10, windowMs: 3_600_000 } });
    }
    await ctx.db.execute(sql`UPDATE vault_keys SET name = ${custom.id} WHERE user_id = 'bia'`);
    const sent: string[] = [];
    const fetch: typeof globalThis.fetch = async (input, init) => {
      sent.push(new Request(input, init).url);
      const chunk = { id: "1", choices: [{ index: 0, delta: { content: "ok" }, finish_reason: "stop" }] };
      return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
    };
    const sources = modelStateSources(agents, ctx.database);

    await checkDueVaultKeys({
      store,
      keyring: loadVaultKeyring(pair.privateKey),
      checker: createHttpKeyChecker({ providers: async (name, value, userId) => checkProviderKey(name, value, { custom: await sources.customProvider(userId, name), fetch }) }),
      logger,
      clock: () => now,
    });

    expect(sent).toEqual(["https://models.example.com/v1/chat/completions"]);
    expect(await store.list("ana")).toMatchObject([{ slot: "current", status: "valid" }]);
    expect(await store.list("bia")).toMatchObject([{ slot: "candidate", status: "checking" }]);
  });
});
