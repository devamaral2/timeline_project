import { describe, expect, it } from "vitest";
import { noRoomProblem } from "./no-room";
import type { AssistantMessage } from "./pi";

const CUSTOM = { name: "Muse", provider: "custom-tadeu-0123456789ab", contextWindow: 32_768, maxTokens: 8_192 };
const CATALOG = { ...CUSTOM, provider: "groq" };

function message(over: { stopReason?: string; content?: unknown[]; input?: number; output?: number; cacheRead?: number } = {}): AssistantMessage {
  const { stopReason = "length", content = [], input = 0, output = 1, cacheRead = 0 } = over;
  return { role: "assistant", content, stopReason, usage: { input, output, cacheRead, cacheWrite: 0 } } as unknown as AssistantMessage;
}

describe("a resposta vazia por falta de espaco", () => {
  it("o pedido que encheu o contexto diz quanto ocupou, contando o que veio do cache, e o que mudar", () => {
    const text = noRoomProblem(message({ input: 3_131, cacheRead: 30_000 }), CUSTOM);
    expect(text).toContain("O pedido ocupou 33.131 dos 32.768 tokens de contexto do modelo Muse");
    expect(text).toContain("aumente o contexto em Configurações → Provedores");
  });

  it("num modelo do catalogo nao manda mudar um limite que a pessoa nao edita", () => {
    expect(noRoomProblem(message({ input: 33_131 }), CATALOG)).toMatch(/contexto maior\.$/);
    expect(noRoomProblem(message({ output: 8_192 }), CATALOG)).not.toContain("Provedores");
  });

  it.each([
    ["o raciocinio gastou a resposta inteira", { input: 20_000, output: 8_192, content: [{ type: "thinking", thinking: "..." }] }],
    ["o provedor nao contou os tokens", { input: 0, output: 0 }],
  ])("%s: fala do limite da resposta, e nao do contexto", (_case, over) => {
    expect(noRoomProblem(message(over), CUSTOM)).toMatch(/^O modelo Muse chegou ao limite da resposta antes de escrever\..*resposta máxima/);
  });

  it.each([
    ["terminou por conta propria", message({ stopReason: "stop", input: 33_131 })],
    ["escreveu alguma coisa antes do corte", message({ input: 33_131, content: [{ type: "text", text: "Oi" }] })],
    ["pediu uma ferramenta", message({ input: 33_131, content: [{ type: "toolCall", id: "c1", name: "x", arguments: {} }] })],
    ["nao houve resposta", undefined],
  ])("nao vale quando o modelo %s", (_case, last) => {
    expect(noRoomProblem(last, CUSTOM)).toBeUndefined();
  });
});
