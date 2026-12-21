import { SqliteVaultKeyStore } from "@repo/domain/persistence";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { generateVaultKeyPair } from "@repo/vault/keygen";
import { loadVaultPublicKey, sealSecret } from "@repo/vault/seal";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createRunKeys } from "./agents/run-keys/run-keys";
import { takeVaultKeyring } from "./config/vault-keyring";
import { createDomainContext } from "./domain";

/**
 * A troca do par do vault de ponta a ponta no worker (spec #435, ADR 0066), na ordem do runbook: a chave salva com a versao 1,
 * o worker com as duas versoes, a API com a publica nova, a recifragem e a versao 1 fora. Quem salvou nao faz nada, e a chave
 * segue saindo pela porta das execucoes em cada passo. O par e lido como o `main.ts` o le, do valor de `VAULT_PRIVATE_KEY`.
 */

const first = generateVaultKeyPair(1);
const second = generateVaultKeyPair(2);
const KEYS = { ana: "sk-sentinela-da-ana-0123456789", bia: "sk-sentinela-da-bia-0123456789", caio: "sk-sentinela-do-caio-0123456789" };

let ctx: SqliteTestContext;
let store: SqliteVaultKeyStore;
const logs: string[] = [];
const logger = { warn: (message: string) => logs.push(message), error: (message: string) => logs.push(message) };

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  store = new SqliteVaultKeyStore(ctx.db);
}, 30_000);

afterAll(async () => {
  await ctx?.stop();
});

/** Grava como a API grava: cifrada com a publica que ela tem naquele momento. */
const save = (userId: keyof typeof KEYS, publicKey: string) =>
  store.saveCandidate({
    userId,
    name: "openai",
    sealed: sealSecret(loadVaultPublicKey(publicKey), { userId, name: "openai" }, KEYS[userId]),
    lastFour: "6789",
    now: new Date(),
    limit: { max: 10, windowMs: 3_600_000 },
  });

/** O worker subindo com este `VAULT_PRIVATE_KEY`: o contexto `domain` e a porta das chaves das execucoes. */
function startWorker(privateKey: string) {
  const keyring = takeVaultKeyring({ VAULT_PRIVATE_KEY: privateKey }, logger);
  const context = createDomainContext({
    database: ctx.database,
    logger,
    vault: { keyring, checker: { check: async () => "accepted" }, pollMs: 10, resealMs: 10 },
  });
  const openKeys = createRunKeys({ store, keyring, logger });
  return {
    jobs: {
      async start() {
        for (const feature of context.features) await feature.start();
      },
      async stop() {
        for (const feature of [...context.features].reverse()) await feature.stop();
      },
    },
    /** A chave que uma execucao da pessoa recebe. */
    async keyOf(userId: keyof typeof KEYS) {
      const keys = openKeys({ userId });
      try {
        return await keys.get("openai");
      } finally {
        keys.dispose();
      }
    },
  };
}

const usable = (userId: string) => vi.waitFor(async () => expect(await store.findUsable(userId, "openai")).toBeDefined());
const versionOf = async (userId: string) => (await store.findUsable(userId, "openai"))?.keyVersion;

describe("a troca do par do vault", () => {
  it("a chave salva com a versao 1 segue valendo antes, durante e depois, sem a pessoa salvar de novo", async () => {
    // Antes da troca: a API e o worker com a versao 1.
    const before = startWorker(first.privateKey);
    await before.jobs.start();
    await save("ana", first.publicKey);
    await usable("ana");
    expect(await before.keyOf("ana")).toBe(KEYS.ana);
    await before.jobs.stop();

    // O worker passa a ter a nova e a anterior, a API ainda cifra com a anterior. Antes da recifragem, a chave ja vale.
    const during = startWorker(`${second.privateKey},${first.privateKey}`);
    expect(await versionOf("ana")).toBe(1);
    expect(await during.keyOf("ana")).toBe(KEYS.ana);

    await during.jobs.start();
    await save("bia", first.publicKey);
    // A API publica a publica nova: o que se salva dali em diante ja nasce na versao 2.
    await save("caio", second.publicKey);
    await vi.waitFor(async () => {
      for (const userId of ["ana", "bia", "caio"]) expect(await versionOf(userId)).toBe(2);
    });
    expect(await during.keyOf("ana")).toBe(KEYS.ana);
    await during.jobs.stop();
    expect(logs.join("\n")).toMatch(/0 ainda usam a v1\. A v1 pode sair de VAULT_PRIVATE_KEY/);

    // A versao 1 sai.
    logs.length = 0;
    const after = startWorker(second.privateKey);
    await after.jobs.start();
    for (const userId of ["ana", "bia", "caio"] as const) expect(await after.keyOf(userId)).toBe(KEYS[userId]);
    await after.jobs.stop();
    expect(logs).toEqual([]);
  });
});
