import { SqliteVaultKeyStore } from "@repo/domain/persistence";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { generateVaultKeyPair } from "@repo/vault/keygen";
import { loadVaultKeyring } from "@repo/vault/open";
import { loadVaultPublicKey, sealSecret } from "@repo/vault/seal";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { createDomainContext } from "..";
import { takeVaultKeyring } from "../../config/vault-keyring";
import type { VaultCheckResult, VaultKeyChecker } from "./key-checker";
import { checkDueVaultKeys, MAX_VAULT_CHECK_ATTEMPTS, VAULT_CHECK_RETRY_DELAYS_MS } from "./vault-key-check";

const pair = generateVaultKeyPair(1);
const publicKey = loadVaultPublicKey(pair.publicKey);
const keyring = loadVaultKeyring(pair.privateKey);
const SECRET = "sk-sentinela-da-rodada-0123456789";

let ctx: SqliteTestContext;
let store: SqliteVaultKeyStore;
let now: Date;
let logs: string[];

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  store = new SqliteVaultKeyStore(ctx.db);
}, 30_000);

beforeEach(async () => {
  await ctx.reset();
  now = new Date("2026-12-21T12:00:00.000Z");
  logs = [];
});

afterAll(async () => {
  await ctx?.stop();
});

const logger = { warn: (message: string) => logs.push(message), error: (message: string) => logs.push(message) };
const save = (userId: string, sealedFor = userId) =>
  store.saveCandidate({
    userId,
    name: "openai",
    sealed: sealSecret(publicKey, { userId: sealedFor, name: "openai" }, SECRET),
    lastFour: "6789",
    now,
    limit: { max: 10, windowMs: 3_600_000 },
  });

function checker(...results: VaultCheckResult[]): VaultKeyChecker & { values: string[] } {
  const values: string[] = [];
  return {
    values,
    async check(_name, value) {
      values.push(value);
      return results[Math.min(values.length, results.length) - 1] as VaultCheckResult;
    },
  };
}

const round = (fake: VaultKeyChecker) => checkDueVaultKeys({ store, keyring, checker: fake, logger, clock: () => now });
const later = (ms: number) => {
  now = new Date(now.getTime() + ms);
};
const listed = async (userId = "ana") => (await store.list(userId))[0];

describe("a rodada da conferencia", () => {
  test("sem resposta, tenta de novo com espera e depois desiste, ainda conferindo", async () => {
    await save("ana");
    const fake = checker("unreachable");
    await round(fake);
    for (const delay of VAULT_CHECK_RETRY_DELAYS_MS) {
      expect(await listed()).toMatchObject({ status: "checking", awaitingCheck: true });
      later(delay - 1);
      await round(fake);
      later(1);
      await round(fake);
    }
    expect(fake.values).toHaveLength(MAX_VAULT_CHECK_ATTEMPTS);
    expect(await listed()).toMatchObject({ status: "checking", awaitingCheck: false });
    later(3_600_000);
    await round(fake);
    expect(fake.values).toHaveLength(MAX_VAULT_CHECK_ATTEMPTS);
  });

  test("um cadastro que nao serve nao e tentado de novo: a tela diz na hora", async () => {
    await save("ana");
    const fake = checker("unusable");
    await round(fake);
    later(3_600_000);
    await round(fake);

    expect(fake.values).toHaveLength(1);
    expect(await listed()).toMatchObject({ slot: "candidate", status: "checking", awaitingCheck: false });
  });

  test("uma nova tentativa que o servico aceita torna a chave valida", async () => {
    await save("ana");
    const fake = checker("unreachable", "accepted");
    await round(fake);
    later(VAULT_CHECK_RETRY_DELAYS_MS[0] as number);
    await round(fake);
    expect(await listed()).toMatchObject({ slot: "current", status: "valid" });
    expect(fake.values).toEqual([SECRET, SECRET]);
  });

  test("so a chave aceita avisa de quem ela e, e a falha do aviso nao a devolve a fila", async () => {
    const accepted: string[] = [];
    const onAccepted = async (userId: string) => {
      accepted.push(userId);
      throw new Error("sem catalogo");
    };
    await save("ana");
    await checkDueVaultKeys({ store, keyring, checker: checker("refused"), logger, onAccepted, clock: () => now });
    expect(accepted).toEqual([]);

    await save("bia");
    await checkDueVaultKeys({ store, keyring, checker: checker("accepted"), logger, onAccepted, clock: () => now });

    expect(accepted).toEqual(["bia"]);
    expect(await listed("bia")).toMatchObject({ status: "valid", awaitingCheck: false });
    expect(logs.join("\n")).toContain("o padrao da pessoa nao foi gravado");
  });

  test("um texto cifrado que e de outra pessoa nao abre e nunca chega ao servico", async () => {
    // A linha e da bia, o texto cifrado foi feito para a ana (copiado de uma para a outra).
    await save("bia", "ana");
    const fake = checker("accepted");
    await round(fake);
    expect(fake.values).toEqual([]);
    expect(await store.findUsable("bia", "openai")).toBeUndefined();
    expect(logs).toEqual([expect.stringContaining("cannot_open")]);
    expect(logs.join()).not.toContain("sentinela");
  });
});

describe("a chave privada na subida do worker", () => {
  const context = (source: Record<string, string | undefined>) =>
    createDomainContext({ database: ctx.database, logger, vault: { keyring: takeVaultKeyring(source, logger) } });

  test.each([[undefined], ["fora-do-formato"]])("sem ela, ou torta, sobe com um aviso que nao repete o valor (%s)", (value) => {
    const source = { VAULT_PRIVATE_KEY: value };
    expect(context(source).features).toEqual([]);
    expect(source).toEqual({});
    expect(logs).toEqual([expect.stringContaining("VAULT_PRIVATE_KEY")]);
    expect(logs.join()).not.toContain("fora-do-formato");
  });

  test("com ela, o contexto traz a conferencia e a recifragem, e ela sai do ambiente", () => {
    const source = { VAULT_PRIVATE_KEY: pair.privateKey };
    expect(context(source).features.map((feature) => feature.name)).toEqual(["vault-key-check", "vault-reseal"]);
    expect(source).toEqual({});
    expect(logs).toEqual([]);
  });
});
