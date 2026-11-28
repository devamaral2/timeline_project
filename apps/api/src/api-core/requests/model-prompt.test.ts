import { expect, test } from "vitest";
import { modelSystemPrompt } from "./model-prompt";

test("com a agenda, o prompt ensina a pôr a conversa num projeto só a pedido; sem a agenda, não", () => {
  expect(modelSystemPrompt({ agenda: true })).toContain("set_conversation_project");
  expect(modelSystemPrompt({ agenda: false })).not.toContain("set_conversation_project");
});
