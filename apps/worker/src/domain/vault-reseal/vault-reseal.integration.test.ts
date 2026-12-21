import { SqliteVaultKeyStore } from "@repo/domain/persistence";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { generateVaultKeyPair } from "@repo/vault/keygen";
import { loadVaultKeyring, openSecret, type VaultKeyring } from "@repo/vault/open";
import { loadVaultPublicKey, sealSecret, type VaultPublicKey } from "@repo/vault/seal";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createDomainContext } from "..";
import { resealVaultKeys, createVaultResealFeature, type VaultResealStore } from "./vault-reseal";

/**
 * A troca do par do vault (spec #435, ADR 0066): o worker com a versao nova e a anterior recifra as linhas do `app.db` e diz,
 * so com contagem e versao, quando a anterior pode sair.
 */

const first = generateVaultKeyPair(1);
const second = generateVaultKeyPair(2);
const oldPublic = loadVaultPublicKey(first.publicKey);
const newPublic = loadVaultPublicKey(second.publicKey);
const before = loadVaultKeyring(first.privateKey);
const during = loadVaultKeyring(`${second.privateKey},${first.privateKey}`);
const after = loadVaultKeyring(second.privateKey);

/** Todos os valores comecam por este trecho: e o que a varredura do log procura. */
const MARK = "sk-sentinela";
const secretOf = (userId: string, name: string, salt = "") => `${MARK}-${userId}-${name}${salt}-0123456789`;

let ctx: SqliteTestContext;
let store: SqliteVaultKeyStore;
let logs: string[];
const now = new Date("2026-12-21T12:00:00.000Z");
const logger = { warn: (message: string) => logs.push(message), error: (message: string) => logs.push(message) };

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  store = new SqliteVaultKeyStore(ctx.db);
}, 30_000);

beforeEach(async () => {
  await ctx.reset();
  logs = [];
});

afterAll(async () => {
  await ctx?.stop();
});

type State = "candidate" | "current" | "rejected";

interface Row {
  id: string;
  user_id: string;
  name: string;
  slot: string;
  status: string;
  key_version: number;
  enc: Buffer;
  ciphertext: Buffer;
}

/** Grava como a API grava (cifrada com a publica) e leva a linha ao estado pedido, como a conferencia faria. */
async function save(userId: string, name: string, { publicKey = oldPublic as VaultPublicKey, state = "current" as State, salt = "", sealedFor = userId } = {}) {
  await store.saveCandidate({
    userId,
    name,
    sealed: sealSecret(publicKey, { userId: sealedFor, name }, secretOf(sealedFor, name, salt)),
    lastFour: "6789",
    now,
    limit: { max: 100, windowMs: 3_600_000 },
  });
  const [claimed] = (await store.claimDue({ now, leaseUntil: new Date(now.getTime() + 60_000), limit: 1 })).slice(-1);
  if (!claimed) throw new Error("nada a conferir");
  if (state === "current") await store.accept(claimed.id, now);
  if (state === "rejected") await store.refuse(claimed.id, now);
}

/** As linhas como estao no banco, na ordem em que a recifragem as le (`id`). */
const rows = (): Row[] =>
  ctx.database.handle.prepare("SELECT id, user_id, name, slot, status, key_version, enc, ciphertext FROM vault_keys ORDER BY id").all() as unknown as Row[];

const open = (keyring: VaultKeyring, row: Row) =>
  openSecret(keyring, { userId: row.user_id, name: row.name }, { keyVersion: row.key_version, enc: row.enc, ciphertext: row.ciphertext });

/** A versao do par em que esta a linha de cada pessoa (um `ulid` do mesmo milissegundo nao diz quem gravou antes). */
const versions = () => Object.fromEntries(rows().map((row) => [row.user_id, row.key_version]));

const pass = (keyring: VaultKeyring = during, using: VaultResealStore = store, batch?: number) =>
  resealVaultKeys({ store: using, keyring, logger, batch });

/** O `store` de verdade com um passo no meio: o que acontece entre a leitura e a escrita, ou uma queda. */
const storeWith = (overrides: Partial<VaultResealStore>): VaultResealStore => ({
  versionCounts: () => store.versionCounts(),
  listByKeyVersion: (input) => store.listByKeyVersion(input),
  replaceSealed: (read, sealed) => store.replaceSealed(read, sealed),
  ...overrides,
});

describe("a recifragem", () => {
  it("passa todas as linhas da versao anterior para a atual, sem mudar o resto", async () => {
    await save("ana", "openai");
    await save("ana", "exa", { state: "candidate" });
    await save("bia", "openai", { state: "rejected" });
    const statesBefore = rows().map(({ id, slot, status }) => ({ id, slot, status }));

    await pass(during, store, 2);

    expect(rows().map(({ id, slot, status }) => ({ id, slot, status }))).toEqual(statesBefore);
    for (const row of rows()) {
      expect(row.key_version).toBe(2);
      expect(open(after, row)).toBe(secretOf(row.user_id, row.name));
    }
    expect(logs).toEqual([expect.stringMatching(/3 linha\(s\) recifrada\(s\).*0 ainda usam a v1.*A v1 pode sair de VAULT_PRIVATE_KEY.*v2/s)]);
  });

  it("a conferencia que ja tinha lido a linha continua valendo depois dela", async () => {
    await save("ana", "openai", { state: "candidate" });
    const [claimed] = rows();

    await pass();
    await store.accept(claimed?.id ?? "", now);

    const found = await store.findUsable("ana", "openai");
    expect(found?.keyVersion).toBe(2);
  });

  it("uma chave apagada ou trocada durante a recifragem fica como a pessoa deixou", async () => {
    await save("ana", "openai");
    await save("bia", "openai");
    await save("caio", "openai");
    let changed = false;
    const changing = storeWith({
      async listByKeyVersion(input) {
        const listed = await store.listByKeyVersion(input);
        if (!changed) {
          changed = true;
          await store.remove("ana", "openai");
          await store.remove("bia", "openai");
          await save("bia", "openai", { publicKey: newPublic, salt: "-trocada" });
        }
        return listed;
      },
    });

    await pass(during, changing);

    expect(await store.findUsable("ana", "openai")).toBeUndefined();
    expect(rows().map((row) => row.user_id).sort()).toEqual(["bia", "caio"]);
    const bia = rows().find((row) => row.user_id === "bia") as Row;
    expect(open(after, bia)).toBe(secretOf("bia", "openai", "-trocada"));
    expect(logs).toEqual([expect.stringMatching(/1 linha\(s\) recifrada\(s\).*0 ainda usam a v1/s)]);
  });

  it("depois de cair no meio, a subida seguinte termina o que faltou", async () => {
    await save("ana", "openai");
    await save("bia", "openai");
    await save("caio", "openai");
    let written = 0;
    const falling = storeWith({
      async replaceSealed(read, sealed) {
        if (written === 1) throw new Error("o processo caiu");
        written += 1;
        return store.replaceSealed(read, sealed);
      },
    });
    await expect(pass(during, falling, 1)).rejects.toThrow("o processo caiu");
    expect(rows().map((row) => row.key_version)).toEqual([2, 1, 1]);
    const done = rows()[0]?.ciphertext;

    await pass(during, store, 1);

    expect(rows().map((row) => row.key_version)).toEqual([2, 2, 2]);
    // A que ja tinha passado nao e cifrada de novo.
    expect(rows()[0]?.ciphertext).toEqual(done);
  });

  it("uma linha que nao abre nao segura as outras, e a anterior ainda nao pode sair", async () => {
    await save("bia", "openai", { sealedFor: "ana" });
    await save("caio", "openai");

    await pass(during, store, 1);

    expect(versions()).toEqual({ bia: 1, caio: 2 });
    expect(logs).toEqual([expect.stringMatching(/1 ainda usam a v1.*1 nao abrem.*ainda nao pode sair/s)]);
    expect(logs.join()).not.toContain("pode sair de VAULT_PRIVATE_KEY");
  });

  it("uma versao que o worker nao tem aparece no log, com a contagem, e as linhas ficam", async () => {
    await save("ana", "openai");
    await save("bia", "openai", { state: "rejected" });

    await pass(after);

    expect(rows().map((row) => row.key_version)).toEqual([1, 1]);
    expect(logs).toEqual([expect.stringMatching(/2 linha\(s\) usam a versao 1 do par, que este worker nao tem/)]);
  });

  it("sem troca em andamento, nao ha o que dizer nem o que mudar", async () => {
    await save("ana", "openai");
    const untouched = rows();

    await pass(before);

    expect(rows()).toEqual(untouched);
    expect(logs).toEqual([]);
  });

  it("o log so traz contagem e versao: nem valor, nem pessoa, nem chave do par", async () => {
    await save("pessoa-ana", "openai");
    await save("pessoa-bia", "openai", { sealedFor: "pessoa-ana" });

    await pass();
    await pass(after);

    const text = logs.join("\n");
    expect(logs.length).toBeGreaterThan(0);
    for (const forbidden of [MARK, "pessoa-", "openai", "6789", ...[first, second].map((pair) => pair.privateKey.slice(3))]) {
      expect(text).not.toContain(forbidden);
    }
  });
});

describe("o job da recifragem no contexto domain", () => {
  const feature = (intervalMs: number) => createVaultResealFeature({ store, keyring: during, logger, intervalMs });

  it("o contexto o traz junto da conferencia", () => {
    const context = createDomainContext({ database: ctx.database, logger, vault: { keyring: during } });

    expect(context.features.map((item) => item.name)).toEqual(["vault-key-check", "vault-reseal"]);
  });

  it("roda na subida e de novo depois: o que a API cifrou com a publica antiga tambem passa", async () => {
    await save("ana", "openai");
    const job = feature(10);
    await job.start();
    try {
      await vi.waitFor(() => expect(versions()).toEqual({ ana: 2 }));
      await save("bia", "openai");
      await vi.waitFor(() => expect(versions()).toEqual({ ana: 2, bia: 2 }));
    } finally {
      await job.stop();
    }
    // Cada recifragem e dita uma vez; a rodada sem novidade fica calada.
    expect(logs).toEqual([expect.stringContaining("1 linha(s) recifrada(s)"), expect.stringContaining("1 linha(s) recifrada(s)")]);
  });

  it("sem novidade, nao repete o aviso a cada rodada", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const rounds = vi.spyOn(store, "versionCounts");
    const job = feature(1_000);
    try {
      await job.start();
      await vi.advanceTimersByTimeAsync(5_000);
      await job.stop();
    } finally {
      vi.useRealTimers();
    }

    expect(rounds.mock.calls.length).toBeGreaterThan(1);
    rounds.mockRestore();
    expect(logs).toEqual([expect.stringMatching(/0 linha\(s\) recifrada\(s\).*0 ainda usam a v1.*A v1 pode sair/s)]);
  });
});
