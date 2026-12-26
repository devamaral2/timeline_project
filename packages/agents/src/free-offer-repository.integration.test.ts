import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AgentsStore } from "./agents-store";
import { openAgentsDatabase } from "./database";

let dir: string;
let store: AgentsStore;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "free-offer-"));
  store = new AgentsStore(openAgentsDatabase(join(dir, "agents.sqlite")));
});

afterAll(async () => {
  await store?.database.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("a oferta do uso gratis no agents.db (ADR 0071)", () => {
  it("antes da primeira publicacao nao ha oferta", async () => {
    expect(await store.freeOffer.read()).toBeUndefined();
  });

  it("a publicacao troca a oferta inteira, e quem le ve o que o worker gravou", async () => {
    await store.freeOffer.publish({ model: "modelo-a", limit: 20 });
    expect(await store.freeOffer.read()).toEqual({ model: "modelo-a", limit: 20 });

    await store.freeOffer.publish({ model: "modelo-b", limit: 5 });
    expect(await store.freeOffer.read()).toEqual({ model: "modelo-b", limit: 5 });
  });

  it("publicar `undefined` desliga o uso gratis e apaga o valor antigo", async () => {
    await store.freeOffer.publish({ model: "modelo-a", limit: 20 });

    await store.freeOffer.publish(undefined);

    expect(await store.freeOffer.read()).toBeUndefined();
  });
});
