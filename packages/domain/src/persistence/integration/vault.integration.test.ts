import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { createSqliteTestContext, type SqliteTestContext } from "../../testing/sqlite-test-context";
import type { SaveVaultKeyInput } from "../../vault/ports/vault-key-store";
import { SqliteVaultKeyStore } from "../vault/sqlite-vault-key.store";

const HOUR = 3_600_000;
const at = (minutes: number) => new Date(Date.UTC(2026, 11, 21, 12, minutes));

/** O texto cifrado de mentira: o repositorio so ve bytes. */
const save = (userId: string, marker: number, minutes = 0, name = "openai"): SaveVaultKeyInput => ({
  userId,
  name,
  sealed: { keyVersion: 1, enc: new Uint8Array([marker]), ciphertext: new Uint8Array([marker, marker]) },
  lastFour: `000${marker}`,
  now: at(minutes),
  limit: { max: 3, windowMs: HOUR },
});

describe("SqliteVaultKeyStore", () => {
  let ctx: SqliteTestContext;
  let store: SqliteVaultKeyStore;

  beforeEach(async () => {
    if (!ctx) {
      ctx = await createSqliteTestContext();
      store = new SqliteVaultKeyStore(ctx.db);
    } else {
      await ctx.reset();
    }
  }, 30000);

  afterAll(async () => {
    await ctx?.stop();
  });

  /** A conferencia que venceu no instante dado, reservada por um minuto. */
  const due = (minutes: number) => store.claimDue({ now: at(minutes), leaseUntil: at(minutes + 1), limit: 10 });
  const checkedKey = async (userId: string, marker: number, minutes = 0) => {
    await store.saveCandidate(save(userId, marker, minutes));
    const [claimed] = await due(minutes);
    await store.accept(claimed!.id, at(minutes));
  };

  test("uma chave salva so e usada depois de aceita, e a pessoa e o nome saem da linha", async () => {
    await store.saveCandidate(save("ana", 1));
    expect(await store.findUsable("ana", "openai")).toBeUndefined();

    const [claimed] = await due(0);
    expect(claimed).toMatchObject({ userId: "ana", name: "openai", keyVersion: 1, attempts: 1 });
    await store.accept(claimed!.id, at(0));

    const usable = await store.findUsable("ana", "openai");
    expect(usable?.enc).toEqual(new Uint8Array([1]));
    expect(usable?.ciphertext).toEqual(new Uint8Array([1, 1]));
    expect(await store.findUsable("bia", "openai")).toBeUndefined();
    expect(await store.list("bia")).toEqual([]);
  });

  test("a recusa da chave em uso so vale para a linha usada: trocada no meio, a nova continua valendo", async () => {
    await checkedKey("ana", 1);
    const used = await store.findUsable("ana", "openai");
    await checkedKey("ana", 2, 1);

    expect(await store.refuseCurrent(used!.id, at(2))).toBe(false);
    const current = await store.findUsable("ana", "openai");
    expect(current?.enc).toEqual(new Uint8Array([2]));

    expect(await store.refuseCurrent(current!.id, at(3))).toBe(true);
    expect(await store.refuseCurrent(current!.id, at(4))).toBe(false);
    expect(await store.findUsable("ana", "openai")).toBeUndefined();
    expect(await store.list("ana")).toMatchObject([{ slot: "current", status: "rejected", checkedAt: at(3) }]);
  });

  test("uma chave nova recusada deixa a anterior valendo, e uma aceita a substitui", async () => {
    await checkedKey("ana", 1);
    await store.saveCandidate(save("ana", 2, 1));
    const [refused] = await due(1);
    await store.refuse(refused!.id, at(1));
    expect((await store.findUsable("ana", "openai"))?.enc).toEqual(new Uint8Array([1]));
    expect((await store.list("ana")).map(({ slot, status, lastFour }) => [slot, status, lastFour]).sort()).toEqual([
      ["candidate", "rejected", "0002"],
      ["current", "valid", "0001"],
    ]);

    await checkedKey("ana", 3, 2);
    expect((await store.findUsable("ana", "openai"))?.enc).toEqual(new Uint8Array([3]));
    expect(await store.list("ana")).toHaveLength(1);
  });

  test("o resultado de uma conferencia atrasada nao desfaz o que a pessoa fez no meio dela", async () => {
    await store.saveCandidate(save("ana", 1));
    const [first] = await due(0);
    await store.saveCandidate(save("ana", 2, 1));
    await store.accept(first!.id, at(1));
    expect(await store.findUsable("ana", "openai")).toBeUndefined();

    const [second] = await due(1);
    await store.remove("ana", "openai");
    await store.accept(second!.id, at(1));
    await store.postpone(second!.id, at(2));
    expect(await store.list("ana")).toEqual([]);
    expect(await due(10)).toEqual([]);
  });

  test("a conferencia reservada nao sai de novo antes da hora, e a desistencia a tira da fila", async () => {
    await store.saveCandidate(save("ana", 1));
    const [claimed] = await due(0);
    expect(await due(0)).toEqual([]);
    await store.postpone(claimed!.id, at(5));
    expect(await due(4)).toEqual([]);
    const [again] = await due(5);
    expect(again?.attempts).toBe(2);
    await store.postpone(again!.id, null);
    expect(await due(60)).toEqual([]);
    expect(await store.list("ana")).toMatchObject([{ status: "checking", awaitingCheck: false }]);
  });

  test("o limite e por pessoa, apagar nao o zera e a janela anda", async () => {
    for (const minutes of [0, 10, 20]) expect((await store.saveCandidate(save("ana", 1, minutes))).saved).toBe(true);
    await store.remove("ana", "openai");
    expect(await store.saveCandidate(save("ana", 1, 30))).toEqual({ saved: false, retryAt: at(60) });
    expect(await store.list("ana")).toEqual([]);
    expect((await store.saveCandidate(save("bia", 1, 30))).saved).toBe(true);
    expect((await store.saveCandidate(save("ana", 1, 60))).saved).toBe(true);
  });
});
