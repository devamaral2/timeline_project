import { describe, expect, it } from "vitest";
import type { ModelChoice } from "./model-catalog";
import type { ModelStateSources } from "./model-decision";
import { AdminOnlyModelError, createUsageReservation } from "./usage-reservation";

/**
 * A origem da credencial de cada pedido (spec #436, ticket #492): o administrador usa a chave do app sem limite e escolhe
 * qualquer modelo do OpenRouter; quem nao e administrador, ou nao se sabe, segue a regra comum.
 */
const FREE = { model: "modelo-gratis", limit: 3 };
const effort = "medium" as const;
const catalog = [
  { id: "openrouter", name: "OpenRouter", models: [{ id: "modelo-gratis" }, { id: "outro/modelo" }] },
  { id: "groq", name: "Groq", models: [{ id: "gpt-oss" }] },
];

function sources(options: { connected?: string[]; default?: ModelChoice } = {}): ModelStateSources {
  return {
    catalog: async () => catalog,
    keys: async () =>
      (options.connected ?? []).map((name) => ({ name, slot: "current" as const, status: "valid" as const, savedAt: new Date(0), checkedAt: new Date(0) })),
    preferences: { get: async () => options.default, setIfAbsent: async (_userId, choice) => choice },
  };
}

/** O auth que diz sim e anota a quem perguntaram. */
const asking = (asked: string[]) => async (userId: string) => {
  asked.push(userId);
  return true;
};

const other: ModelChoice = { provider: "free", model: "outro/modelo", effort };

describe("o administrador na reserva de uso", () => {
  it("sem chave nem escolha, o administrador usa o modelo do app sem vaga e sem limite", async () => {
    const reserve = createUsageReservation(sources(), FREE);

    expect(await reserve({ userId: "ana", admin: true })).toEqual({ credential: "admin", provider: "openrouter", model: "modelo-gratis" });
    expect(await reserve({ userId: "ana" })).toMatchObject({ credential: "free", limit: 3 });
  });

  it("o administrador escolhe outro modelo do OpenRouter com a chave do app", async () => {
    const reserve = createUsageReservation(sources(), FREE);

    expect(await reserve({ userId: "ana", model: other, admin: true })).toEqual({ credential: "admin", provider: "openrouter", model: "outro/modelo" });
  });

  it("a pessoa comum que pede outro modelo do app e recusada, tambem quando se diz administradora so no corpo", async () => {
    const reserve = createUsageReservation(sources(), FREE);

    await expect(reserve({ userId: "ana", model: other })).rejects.toBeInstanceOf(AdminOnlyModelError);
    await expect(reserve({ userId: "ana", model: other, admin: false })).rejects.toBeInstanceOf(AdminOnlyModelError);
  });

  it("o modelo gratis em si segue valendo para todos, com vaga para a pessoa comum", async () => {
    const reserve = createUsageReservation(sources(), FREE);
    const own: ModelChoice = { provider: "free", model: "modelo-gratis", effort };

    expect(await reserve({ userId: "ana", model: own })).toMatchObject({ credential: "free" });
    expect(await reserve({ userId: "ana", model: own, admin: true })).toMatchObject({ credential: "admin", model: "modelo-gratis" });
  });

  it("quem tem chave e escolhe o provedor dela segue com a chave dela, mesmo sendo administrador", async () => {
    const reserve = createUsageReservation(sources({ connected: ["groq"], default: { provider: "groq", model: "gpt-oss", effort } }), FREE);

    expect(await reserve({ userId: "ana", admin: true })).toEqual({ credential: "own", provider: "groq", model: "gpt-oss" });
  });

  it("sem o uso gratis neste ambiente, nao ha chave do app nem para o administrador", async () => {
    const reserve = createUsageReservation(sources(), undefined);

    expect(await reserve({ userId: "ana", admin: true })).toEqual({ credential: "own" });
    // Nao ha o que o administrador use: o pedido segue como o de qualquer um e o worker o recusa (modelo aposentado).
    expect(await reserve({ userId: "ana", model: other, admin: true })).toEqual({ credential: "own", provider: "free", model: "outro/modelo" });
  });

  describe("quando o pedido nao traz o papel, quem o diz e o auth, perguntado so se a chave do app entra em jogo", () => {
    it("pergunta, e o administrador usa o app sem limite", async () => {
      const asked: string[] = [];
      const reserve = createUsageReservation(sources(), FREE, { isAdmin: asking(asked) });

      expect(await reserve({ userId: "ana" })).toMatchObject({ credential: "admin" });
      expect(asked).toEqual(["ana"]);
    });

    it("nao pergunta a quem usa a propria chave", async () => {
      const asked: string[] = [];
      const reserve = createUsageReservation(sources({ connected: ["groq"], default: { provider: "groq", model: "gpt-oss", effort } }), FREE, {
        isAdmin: asking(asked),
      });

      expect(await reserve({ userId: "ana" })).toMatchObject({ credential: "own" });
      expect(asked).toEqual([]);
    });

    it("a resposta nao, ou a falha da pergunta, e pessoa comum", async () => {
      const no = createUsageReservation(sources(), FREE, { isAdmin: async () => false });
      const down = createUsageReservation(sources(), FREE, {
        isAdmin: async () => {
          throw new Error("auth fora do ar");
        },
      });

      expect(await no({ userId: "ana" })).toMatchObject({ credential: "free" });
      expect(await down({ userId: "ana" })).toMatchObject({ credential: "free" });
      await expect(down({ userId: "ana", model: other })).rejects.toBeInstanceOf(AdminOnlyModelError);
    });

    it("o papel que o pedido traz vale sem perguntar", async () => {
      const asked: string[] = [];
      const reserve = createUsageReservation(sources(), FREE, { isAdmin: asking(asked) });

      expect(await reserve({ userId: "ana", admin: false })).toMatchObject({ credential: "free" });
      expect(asked).toEqual([]);
    });
  });
});
