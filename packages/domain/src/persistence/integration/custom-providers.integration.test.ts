import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { createSqliteTestContext, type SqliteTestContext } from "../../testing/sqlite-test-context";
import type { CustomProviderRecord } from "../../vault/ports/custom-provider-store";
import { SqliteCustomProviderStore } from "../vault/sqlite-custom-provider.store";
import { SqliteVaultKeyStore } from "../vault/sqlite-vault-key.store";

const provider = (id: string, changes: Partial<CustomProviderRecord> = {}): CustomProviderRecord => ({
  id: `custom-${id}`,
  name: id,
  baseUrl: `https://${id}.exemplo.com/v1`,
  api: "openai-completions",
  authHeader: true,
  models: [{ id: "m", name: "M", reasoning: true, images: false, contextWindow: 128_000, maxTokens: 16_384 }],
  ...changes,
});

describe("SqliteCustomProviderStore", () => {
  let ctx: SqliteTestContext;
  let store: SqliteCustomProviderStore;
  let vault: SqliteVaultKeyStore;
  let minute = 0;

  beforeEach(async () => {
    if (!ctx) {
      ctx = await createSqliteTestContext();
      store = new SqliteCustomProviderStore(ctx.db, () => new Date(Date.UTC(2026, 11, 27, 12, minute++)));
      vault = new SqliteVaultKeyStore(ctx.db);
    } else {
      await ctx.reset();
    }
  }, 30000);

  afterAll(async () => {
    await ctx?.stop();
  });

  const saveKey = (userId: string, name: string) =>
    vault.saveCandidate({
      userId, name, sealed: { keyVersion: 1, enc: new Uint8Array([1]), ciphertext: new Uint8Array([1]) }, lastFour: null, now: new Date(), limit: { max: 10, windowMs: 3_600_000 },
    });

  test("cada pessoa ve so as suas, na ordem em que as criou", async () => {
    await store.create("ana", provider("zeta"), 5);
    await store.create("ana", provider("alfa", { authHeader: false, api: "anthropic-messages" }), 5);
    await store.create("bia", provider("da-bia"), 5);

    expect(await store.list("ana")).toEqual([provider("zeta"), provider("alfa", { authHeader: false, api: "anthropic-messages" })]);
    expect(await store.get("bia", "custom-da-bia")).toEqual(provider("da-bia"));
    expect(await store.get("ana", "custom-da-bia")).toBeUndefined();
  });

  test("o limite e por pessoa e nada passa dele", async () => {
    expect(await store.create("ana", provider("um"), 1)).toBe(true);
    expect(await store.create("ana", provider("dois"), 1)).toBe(false);
    expect(await store.create("bia", provider("tres"), 1)).toBe(true);
    expect((await store.list("ana")).map((item) => item.name)).toEqual(["um"]);
  });

  test("a mudanca nao alcanca a de outra pessoa, e o banco nao deixa o endereco, o id nem a dona mudarem", async () => {
    await store.create("ana", provider("api"), 5);
    const { id: _id, baseUrl: _baseUrl, ...change } = provider("api", { name: "nova", authHeader: false });

    expect(await store.update("bia", "custom-api", change)).toBe(false);
    expect(await store.update("ana", "custom-api", change)).toBe(true);
    expect(await store.list("ana")).toEqual([provider("api", { name: "nova", authHeader: false })]);

    for (const set of ["base_url = 'https://outro.exemplo.com'", "id = 'custom-outra'", "user_id = 'bia'"]) {
      await expect(ctx.query(`UPDATE custom_providers SET ${set}`), set).rejects.toThrow(/never change/);
    }
  });

  test("corrigir o cadastro devolve a fila a chave que nao foi aceita, sem tocar na que ja vale", async () => {
    await store.create("ana", provider("api"), 5);
    const { id: _id, baseUrl: _baseUrl, ...change } = provider("api");
    const claim = () => vault.claimDue({ now: new Date("2099-01-01"), leaseUntil: new Date("2099-01-02"), limit: 5 });
    await saveKey("ana", "custom-api");
    await vault.accept((await claim())[0]!.id, new Date());
    await saveKey("ana", "custom-api");
    await vault.postpone((await claim())[0]!.id, null);
    expect(await vault.list("ana")).toMatchObject([{ slot: "candidate", awaitingCheck: false }, { slot: "current", status: "valid" }]);

    expect(await store.update("ana", "custom-api", change)).toBe(true);

    expect(await vault.list("ana")).toMatchObject([{ slot: "candidate", status: "checking", awaitingCheck: true }, { slot: "current", status: "valid" }]);
    expect(await claim()).toMatchObject([{ name: "custom-api", attempts: 1 }]);
  });

  test("a conferencia que comecou com o cadastro antigo nao grava nada depois da correcao", async () => {
    await store.create("ana", provider("api"), 5);
    const { id: _id, baseUrl: _baseUrl, ...change } = provider("api");
    const claim = () => vault.claimDue({ now: new Date("2099-01-01"), leaseUntil: new Date("2099-01-02"), limit: 5 });
    await saveKey("ana", "custom-api");
    const old = (await claim())[0]!;

    expect(await store.update("ana", "custom-api", change)).toBe(true);
    for (const late of [() => vault.postpone(old.id, null), () => vault.refuse(old.id, new Date()), () => vault.accept(old.id, new Date())]) {
      await late();
      expect(await vault.list("ana")).toMatchObject([{ slot: "candidate", status: "checking", awaitingCheck: true }]);
    }

    const next = (await claim())[0]!;
    expect(next).toMatchObject({ name: "custom-api", attempts: 1, ciphertext: old.ciphertext });
    await vault.accept(next.id, new Date());
    expect(await vault.list("ana")).toMatchObject([{ slot: "current", status: "valid" }]);
  });

  test("corrigir o cadastro tambem devolve a fila a chave em uso que o servico recusou", async () => {
    await store.create("ana", provider("api"), 5);
    const { id: _id, baseUrl: _baseUrl, ...change } = provider("api");
    const claim = () => vault.claimDue({ now: new Date("2099-01-01"), leaseUntil: new Date("2099-01-02"), limit: 5 });
    await store.create("bia", provider("da-bia"), 5);
    for (const [userId, name] of [["ana", "custom-api"], ["ana", "openai"], ["bia", "custom-da-bia"]] as const) {
      await saveKey(userId, name);
      const key = (await claim())[0]!;
      await vault.accept(key.id, new Date());
      expect(await vault.refuseCurrent(key.id, new Date())).toBe(true);
    }

    expect(await store.update("ana", "custom-da-bia", change)).toBe(false);
    expect(await store.update("ana", "custom-api", change)).toBe(true);

    const keys = await vault.list("ana");
    expect(keys.find((key) => key.name === "custom-api")).toMatchObject({ slot: "candidate", status: "checking", awaitingCheck: true, checkedAt: null });
    expect(keys.find((key) => key.name === "openai")).toMatchObject({ slot: "current", status: "rejected" });
    expect(await vault.list("bia")).toMatchObject([{ slot: "current", status: "rejected" }]);

    await vault.accept((await claim())[0]!.id, new Date());
    expect(await vault.findUsable("ana", "custom-api")).toBeDefined();
  });

  test("remover apaga as chaves dela, so as desta pessoa e desta API", async () => {
    await store.create("ana", provider("api"), 5);
    for (const [userId, name] of [["ana", "custom-api"], ["ana", "openai"], ["bia", "openai"]] as const) await saveKey(userId, name);

    expect(await store.remove("bia", "custom-api")).toBe(false);
    expect(await vault.list("ana")).toHaveLength(2);
    expect(await store.remove("ana", "custom-api")).toBe(true);

    expect(await store.list("ana")).toEqual([]);
    expect((await vault.list("ana")).map((key) => key.name)).toEqual(["openai"]);
    expect(await vault.list("bia")).toHaveLength(1);
  });

  test("a chave que chega depois da remocao, ou para a API de outra pessoa, nao e gravada nem conta no limite", async () => {
    await store.create("ana", provider("api"), 5);
    await store.create("bia", provider("da-bia"), 5);
    await store.remove("ana", "custom-api");

    for (const name of ["custom-api", "custom-da-bia"]) expect(await saveKey("ana", name)).toEqual({ saved: false, gone: true });

    expect(await vault.list("ana")).toEqual([]);
    expect(await ctx.query("SELECT * FROM vault_saves")).toMatchObject({ rows: [] });
  });
});
