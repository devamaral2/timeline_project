import { describe, expect, it } from "vitest";
import type { AgentMessage } from "./pi";
import { withoutStaleThinking } from "./transcript";

const assistant = (api: string, thinking: string) =>
  ({ role: "assistant", api, content: [{ type: "thinking", thinking }, { type: "toolCall", id: "c", name: "t", arguments: {} }] }) as unknown as AgentMessage;
const result = (text: string) => ({ role: "toolResult", content: [{ type: "text", text }] }) as unknown as AgentMessage;
const thinkingOf = (messages: AgentMessage[]) =>
  messages.flatMap((message) => (message.role === "assistant" ? message.content.flatMap((block) => (block.type === "thinking" ? [block.thinking] : [])) : []));

describe("withoutStaleThinking", () => {
  it.each(["anthropic-messages", "openai-completions"])("em %s, o raciocinio depois do trecho trocado sai e o de antes fica", (api) => {
    const stored = [assistant(api, "antes"), result("x [REDACTED:api_key]"), assistant(api, "depois")];
    expect(thinkingOf(withoutStaleThinking(stored))).toEqual(["antes"]);
  });

  it("a mascara por valor exato tambem conta", () => {
    const stored = [result("chave [chave oculta]"), assistant("anthropic-messages", "depois")];
    expect(thinkingOf(withoutStaleThinking(stored))).toEqual([]);
  });

  it("nas APIs responses o item de raciocinio fica: e o par da chamada de ferramenta", () => {
    const stored = [result("x [REDACTED:api_key]"), assistant("openai-codex-responses", "depois")];
    expect(withoutStaleThinking(stored)).toEqual(stored);
  });

  it("sem nada trocado, a transcricao volta igual", () => {
    const stored = [assistant("anthropic-messages", "antes"), result("x"), assistant("anthropic-messages", "depois")];
    expect(withoutStaleThinking(stored)).toEqual(stored);
  });
});
