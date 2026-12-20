import { describe, expect, it } from "vitest";
import { estimateTextTokens, estimateTokensOfChars } from "./token-estimate";
import { estimateTokens } from "./compaction";
import { historyTurnTokens } from "./conversation-history";

describe("a estimativa de tokens (S7): uma so, de 4 caracteres por token, arredondada para cima", () => {
  it("conta 4 caracteres por token e arredonda para cima", () => {
    expect(estimateTokensOfChars(0)).toBe(0);
    expect(estimateTokensOfChars(1)).toBe(1);
    expect(estimateTokensOfChars(4)).toBe(1);
    expect(estimateTokensOfChars(5)).toBe(2);
    expect(estimateTextTokens("a".repeat(400))).toBe(100);
  });

  it("a compactacao e o historico da conversa estimam do mesmo jeito", () => {
    const text = "a".repeat(401);
    expect(estimateTokens({ role: "user", content: text, timestamp: 0 } as never)).toBe(estimateTextTokens(text));
    expect(historyTurnTokens({ question: "a".repeat(200), answer: "b".repeat(201) } as never)).toBe(estimateTextTokens(text));
  });
});
