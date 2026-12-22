import { describe, expect, test } from "vitest";
import { createUsageReservation } from "@repo/agents/catalog";
import { fakeModelSources } from "./testing/chat-creation-kit";
import { freeOfferOf, freeUsageOf, type FreeOfferSources, reserveUsageFromOffer } from "./free-offer";

const MODEL = "~deepseek/deepseek-flash-latest";
const sources = (over: Partial<FreeOfferSources> = {}): FreeOfferSources => ({
  settings: async () => ({ model: MODEL, limit: 10 }),
  used: async () => 4,
  published: async () => [{ id: "openrouter", name: "OpenRouter", models: [{ id: "x-ai/grok-4.7", name: "Grok 4.7" }] }],
  ...over,
});

describe("o uso gratis de quem pergunta", () => {
  test("a pessoa comum ve o que usou e o que resta do total", async () => {
    expect(await freeUsageOf(sources(), { userId: "ana" })).toEqual({ status: "limited", model: MODEL, used: 4, limit: 10, remaining: 6 });
  });

  test("passou do total (o limite baixou): resta zero, nunca negativo", async () => {
    expect(await freeUsageOf(sources({ used: async () => 12 }), { userId: "ana" })).toEqual({ status: "limited", model: MODEL, used: 12, limit: 10, remaining: 0 });
  });

  test("o administrador nao tem limite, e a conta dele nem e lida", async () => {
    let read = 0;
    const counting = sources({ used: async () => { read += 1; return 4; } });
    expect(await freeUsageOf(counting, { userId: "ana", admin: true })).toEqual({ status: "unlimited", model: MODEL });
    expect(read).toBe(0);
  });

  test("sem o uso gratis neste ambiente, ou sem o banco do agente, nao ha", async () => {
    expect(await freeUsageOf(sources({ settings: async () => undefined }), { userId: "ana" })).toEqual({ status: "off" });
    expect(await freeUsageOf(sources({ used: undefined }), { userId: "ana" })).toEqual({ status: "off" });
  });
});

describe("o que o seletor recebe do uso gratis", () => {
  test("a pessoa comum so recebe o saldo; o catalogo nem e lido", async () => {
    let read = 0;
    const offer = await freeOfferOf(sources({ published: async () => { read += 1; return undefined; } }), { userId: "ana" });
    expect(offer).toEqual({ usage: { status: "limited", model: MODEL, used: 4, limit: 10, remaining: 6 } });
    expect(read).toBe(0);
  });

  test("o administrador recebe tambem os modelos do OpenRouter publicados", async () => {
    expect(await freeOfferOf(sources(), { userId: "ana", admin: true })).toEqual({
      usage: { status: "unlimited", model: MODEL },
      adminModels: [{ id: "x-ai/grok-4.7", name: "Grok 4.7" }],
    });
  });

  test("antes de o worker publicar o catalogo, o administrador so tem o modelo gratis", async () => {
    expect(await freeOfferOf(sources({ published: async () => undefined }), { userId: "ana", admin: true })).toEqual({ usage: { status: "unlimited", model: MODEL }, adminModels: [] });
  });
});

describe("o registro de uso le a oferta a cada pedido, nao uma vez na subida (ADR 0071)", () => {
  const modelSources = fakeModelSources();

  test("o limite que o worker gravou depois vale no pedido seguinte, sem reiniciar a API", async () => {
    let offer: { model: string; limit: number } | undefined;
    const reserve = reserveUsageFromOffer(modelSources, async () => offer);

    expect(await reserve({ userId: "ana" })).toMatchObject({ credential: "own" });

    offer = { model: MODEL, limit: 2 };
    expect(await reserve({ userId: "ana" })).toMatchObject({ credential: "free", limit: 2 });

    offer = { model: MODEL, limit: 7 };
    expect(await reserve({ userId: "ana" })).toMatchObject({ credential: "free", limit: 7 });

    offer = undefined;
    expect(await reserve({ userId: "ana" })).toMatchObject({ credential: "own" });
  });

  test("decide como `createUsageReservation` com a mesma oferta", async () => {
    const offer = { model: MODEL, limit: 3 };
    expect(await reserveUsageFromOffer(modelSources, async () => offer)({ userId: "ana" })).toEqual(await createUsageReservation(modelSources, offer)({ userId: "ana" }));
  });
});
