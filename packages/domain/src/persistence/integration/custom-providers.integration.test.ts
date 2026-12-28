import { MAX_CUSTOM_PROVIDERS } from "@repo/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addCustomProvider, removeCustomProvider, updateCustomProvider } from "../../custom-providers/custom-providers";
import { createSqliteTestContext, type SqliteTestContext } from "../../testing";
import { SqliteCustomProviderStore } from "../custom-providers/sqlite-custom-provider.store";
import { SqliteVaultKeyStore } from "../vault/sqlite-vault-key.store";

let ctx: SqliteTestContext;

beforeAll(async () => {
  ctx = await createSqliteTestContext();
});

afterAll(async () => {
  await ctx.stop();
});

const store = () => new SqliteCustomProviderStore(ctx.database);
const input = (name: string, changes: object = {}) => ({ name, baseUrl: "https://models.example.com/v1/", models: [{ id: "glimmer", name: "Glimmer" }], ...changes });

describe("os provedores que a pessoa acrescenta", () => {
  it("guarda o endereço normalizado e só o entrega à dona", async () => {
    const saved = await addCustomProvider(store(), "ana", input("Exemplo", { models: [{ id: "glimmer" }, { id: "glimmer", name: "Outro" }, { id: "b", name: "B" }] }));

    expect(saved).toEqual({ id: expect.stringMatching(/^custom-[0-9a-z]{26}$/), name: "Exemplo", baseUrl: "https://models.example.com/v1", models: [{ id: "glimmer", name: "glimmer" }, { id: "b", name: "B" }] });
    expect(await store().list("ana")).toEqual([saved]);
    expect(await store().find("ana", saved.id)).toEqual(saved);
    expect(await store().list("bia")).toEqual([]);
    expect(await store().find("bia", saved.id)).toBeUndefined();
    await expect(updateCustomProvider(store(), "bia", saved.id, input("Meu"))).rejects.toThrow("Provedor não encontrado.");
    await expect(removeCustomProvider(store(), "bia", saved.id)).rejects.toThrow("Provedor não encontrado.");
    expect(await store().list("ana")).toEqual([saved]);
  });

  it("muda o nome e os modelos, nunca o endereço", async () => {
    const saved = await addCustomProvider(store(), "carla", input("Um"));
    const changed = await updateCustomProvider(store(), "carla", saved.id, { ...input("um", { baseUrl: "https://outro.example.com" }), models: [{ id: "novo" }] });

    expect(changed).toEqual({ ...saved, name: "um", models: [{ id: "novo", name: "novo" }] });
    expect(await store().list("carla")).toEqual([changed]);
  });

  it("recusa o endereço que não serve, o nome repetido e o que passa do limite", async () => {
    await expect(addCustomProvider(store(), "davi", input("Local", { baseUrl: "https://localhost/v1" }))).rejects.toMatchObject({ code: "custom_provider_address_invalid" });
    const first = await addCustomProvider(store(), "davi", input("P0"));
    await expect(addCustomProvider(store(), "davi", input("p0"))).rejects.toMatchObject({ code: "custom_provider_name_taken" });
    for (let index = 1; index < MAX_CUSTOM_PROVIDERS; index += 1) await addCustomProvider(store(), "davi", input(`P${index}`));
    await expect(addCustomProvider(store(), "davi", input("Mais um"))).rejects.toMatchObject({ code: "custom_provider_limit_reached" });
    await expect(updateCustomProvider(store(), "davi", first.id, input("P1"))).rejects.toMatchObject({ code: "custom_provider_name_taken" });
    expect(await updateCustomProvider(store(), "davi", first.id, input("P0"))).toMatchObject({ id: first.id });
  });

  it("remover apaga também as chaves dele no vault, e só elas", async () => {
    const vault = new SqliteVaultKeyStore(ctx.database);
    const saved = await addCustomProvider(store(), "eva", input("Um"));
    const sealed = { keyVersion: 1, enc: new Uint8Array([1]), ciphertext: new Uint8Array([2]) };
    for (const name of [saved.id, "openai"]) {
      await vault.saveCandidate({ userId: "eva", name, sealed, lastFour: null, now: new Date(), limit: { max: 10, windowMs: 1000 } });
    }

    await removeCustomProvider(store(), "eva", saved.id);

    expect(await store().list("eva")).toEqual([]);
    expect((await vault.list("eva")).map((key) => key.name)).toEqual(["openai"]);

    // Um pedido que ja tinha passado pela conferencia do nome nao deixa a chave orfa, nem a grava no provedor de outra pessoa.
    const other = await addCustomProvider(store(), "fabio", input("Um"));
    for (const name of [saved.id, other.id]) {
      await expect(vault.saveCandidate({ userId: "eva", name, sealed, lastFour: null, now: new Date(), limit: { max: 10, windowMs: 1000 } })).rejects.toThrow("Provedor não encontrado.");
    }
    expect((await vault.list("eva")).map((key) => key.name)).toEqual(["openai"]);
  });
});
