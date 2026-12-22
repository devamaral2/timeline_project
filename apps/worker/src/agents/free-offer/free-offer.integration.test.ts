import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentsStore, openAgentsDatabase } from "@repo/agents/store";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFreeOfferFeature } from "./free-offer";

let dir: string;
let store: AgentsStore;
const logs: string[] = [];
const logger = { warn: (message: string) => logs.push(message), error: (message: string) => logs.push(message) };

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "free-offer-worker-"));
  store = new AgentsStore(openAgentsDatabase(join(dir, "agents.sqlite")));
});

afterAll(async () => {
  await store?.database.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("a oferta gratis que o worker grava na subida (ADR 0071)", () => {
  it("grava o modelo e o limite que o worker leu do ambiente dele", async () => {
    await createFreeOfferFeature({ store, settings: { model: "modelo-a", limit: 20 }, logger }).start();

    expect(await store.freeOffer.read()).toEqual({ model: "modelo-a", limit: 20 });
  });

  it("um worker reiniciado com outro limite vale na hora, para quem le do banco", async () => {
    await createFreeOfferFeature({ store, settings: { model: "modelo-a", limit: 50 }, logger }).start();

    expect(await store.freeOffer.read()).toEqual({ model: "modelo-a", limit: 50 });
  });

  it("sem a oferta (variavel faltando ou invalida), grava `desligada`: o valor antigo some", async () => {
    await createFreeOfferFeature({ store, settings: undefined, logger }).start();

    expect(await store.freeOffer.read()).toBeUndefined();
  });

  it("uma falha ao gravar nao derruba o worker: fica dito no log", async () => {
    const broken = { freeOffer: { publish: async () => Promise.reject(new Error("banco travado")) } } as unknown as AgentsStore;

    await expect(Promise.resolve(createFreeOfferFeature({ store: broken, settings: { model: "m", limit: 1 }, logger }).start())).resolves.toBeUndefined();

    expect(logs.at(-1)).toContain("banco travado");
  });
});
