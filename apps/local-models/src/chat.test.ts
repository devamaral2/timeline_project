import { expect, it } from "vitest";
import { fitHistory } from "./chat";
import type { RunningModel } from "./llama-server";

/** Um modelo em que cada letra e um token. */
const model = (contextTokens: number): RunningModel => ({
  contextTokens,
  death: () => null,
  post: async (path, body) => {
    const { messages = [], content = "" } = body as { messages?: { content: string }[]; content?: string };
    return Response.json(path === "/apply-template" ? { prompt: messages.map((message) => message.content).join("") } : { tokens: [...content] });
  },
});
const exchanges = Array.from({ length: 10 }, (_, index) => ({ user: `${index}`.repeat(100), assistant: "r".repeat(100) }));
const signal = new AbortController().signal;

it("a conversa que cabe vai inteira", async () => {
  expect(await fitHistory(model(16_384), exchanges, "e agora?", signal)).toHaveLength(21);
});

it("a que não cabe perde só as trocas mais antigas, nunca a pergunta", async () => {
  const messages = await fitHistory(model(1200), exchanges, "e agora?", signal);
  // 1200 menos a reserva da resposta (300) e a margem (64): 836 letras, a pergunta e 4 trocas de 200.
  expect(messages).toHaveLength(9);
  expect(messages[0]?.content[0]).toBe("6");
  expect(messages.at(-1)).toEqual({ role: "user", content: "e agora?" });
});

it("a pergunta maior que o modelo é recusada com o tamanho dele", async () => {
  await expect(fitHistory(model(1200), exchanges, "x".repeat(5000), signal)).rejects.toMatchObject({ reason: "context", detail: "1200" });
});
