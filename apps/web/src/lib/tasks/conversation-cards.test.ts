import { expect, test } from "vitest";
import { requestFixture } from "@/test/fake-api/requests";
import { CONVERSATION_REQUEST_LIMIT, isConversation } from "./conversation-cards";

test("so o pedido `chat` e conversa: o pedido avulso fica de fora", () => {
  expect(isConversation(requestFixture({ id: "c", kind: "chat" }))).toBe(true);
  expect(isConversation(requestFixture({ id: "e", kind: "request" }))).toBe(false);
});

test("a janela de pedidos da gaveta de execução é 50", () => {
  expect(CONVERSATION_REQUEST_LIMIT).toBe(50);
});
