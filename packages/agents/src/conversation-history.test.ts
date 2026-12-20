import { describe, expect, it } from "vitest";
import {
  DEFAULT_HISTORY_SETTINGS,
  type HistorySettings,
  type HistoryTurn,
  historyTurnTokens,
  planHistory,
  readConversationSummary,
} from "./conversation-history";

/** 400 caracteres = 100 tokens pela estimativa de 4 caracteres por token. */
const filler = (tokens: number) => "x".repeat(tokens * 4);
/** Um turno de `tokens` tokens: a pergunta e a resposta somam o valor. */
const turn = (id: string, tokens: number): HistoryTurn => ({ id, question: filler(tokens / 2), answer: filler(tokens / 2) });
const settings = (over: Partial<HistorySettings> = {}): HistorySettings => ({ ...DEFAULT_HISTORY_SETTINGS, ...over });

describe("DEFAULT_HISTORY_SETTINGS", () => {
  it("guarda 30.000 tokens de trocas recentes e resume quando o que ficou de fora passa de 30.000", () => {
    expect(DEFAULT_HISTORY_SETTINGS).toEqual({ historyBudgetTokens: 30_000, summaryTriggerTokens: 30_000 });
  });
});

describe("historyTurnTokens", () => {
  it("conta a pergunta e a resposta a 4 caracteres por token", () => {
    expect(historyTurnTokens({ id: "a", question: "x".repeat(40), answer: "y".repeat(8) })).toBe(12);
  });
});

describe("planHistory", () => {
  it("mantem todas as trocas quando cabem no orcamento", () => {
    const turns = [turn("a", 100), turn("b", 100)];

    const plan = planHistory(turns, settings({ historyBudgetTokens: 250 }));

    expect(plan.recent.map((t) => t.id)).toEqual(["a", "b"]);
    expect(plan.outside).toEqual([]);
    expect(plan.summarize).toBe(false);
  });

  it("guarda as mais recentes ate o orcamento e deixa as mais antigas de fora, em ordem", () => {
    const turns = [turn("a", 100), turn("b", 100), turn("c", 100), turn("d", 100)];

    const plan = planHistory(turns, settings({ historyBudgetTokens: 250 }));

    expect(plan.recent.map((t) => t.id)).toEqual(["c", "d"]);
    expect(plan.outside.map((t) => t.id)).toEqual(["a", "b"]);
    expect(plan.recentTokens).toBe(200);
    expect(plan.outsideTokens).toBe(200);
  });

  it("nunca passa do orcamento: a troca que nao cabe fica de fora, e as mais antigas com ela", () => {
    const turns = [turn("a", 10), turn("b", 300), turn("c", 100)];

    const plan = planHistory(turns, settings({ historyBudgetTokens: 250 }));

    expect(plan.recent.map((t) => t.id)).toEqual(["c"]);
    expect(plan.outside.map((t) => t.id)).toEqual(["a", "b"]);
  });

  it("uma unica troca maior que o orcamento nao entra", () => {
    const plan = planHistory([turn("a", 500)], settings({ historyBudgetTokens: 250 }));

    expect(plan.recent).toEqual([]);
    expect(plan.outside.map((t) => t.id)).toEqual(["a"]);
  });

  it("pede o resumo so quando o que ficou de fora passa do gatilho (igual ao gatilho nao pede)", () => {
    const turns = [turn("a", 100), turn("b", 100), turn("c", 100)];
    const base = { historyBudgetTokens: 100 };

    expect(planHistory(turns, settings({ ...base, summaryTriggerTokens: 200 })).summarize).toBe(false);
    expect(planHistory(turns, settings({ ...base, summaryTriggerTokens: 199 })).summarize).toBe(true);
  });

  it("sem trocas nao ha o que resumir", () => {
    expect(planHistory([], settings())).toMatchObject({ recent: [], outside: [], summarize: false, outsideTokens: 0 });
  });
});

describe("readConversationSummary", () => {
  it("le o resumo guardado nos metadados da conversa", () => {
    const meta = { summary: { text: "Falamos do dentista.", summarizedThroughTurnId: "r-9" } };

    expect(readConversationSummary(meta)).toEqual({ text: "Falamos do dentista.", summarizedThroughTurnId: "r-9" });
  });

  it.each([{}, { summary: null }, { summary: "texto" }, { summary: { text: "", summarizedThroughTurnId: "r" } }, { summary: { text: "x" } }])(
    "ignora metadados sem um resumo valido: %j",
    (meta) => {
      expect(readConversationSummary(meta)).toBeUndefined();
    },
  );
});
