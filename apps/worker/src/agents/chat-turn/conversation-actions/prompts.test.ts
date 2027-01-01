import { GENERATIVE_UI_INSTRUCTIONS } from "@repo/generative-ui";
import { expect, test } from "vitest";
import { modelInstructions } from "../model/model-prompt";
import { SEND_TO_REVIEW_TOOL, SET_PROJECT_TOOL } from "./conversation-actions";

test.each([false, true])("o prompt do modo modelo nao manda mais a pessoa fazer no app o que as ferramentas da conversa fazem (janela pequena: %s)", (small) => {
  expect(modelInstructions(small)).toContain(SET_PROJECT_TOOL);
  expect(modelInstructions(small)).toContain(SEND_TO_REVIEW_TOOL);
  expect(modelInstructions(small)).not.toMatch(/mover esta conversa de projeto/);
});

test("as telas geradas entram no modo modelo, menos na janela pequena", () => {
  expect(modelInstructions(false)).toContain(GENERATIVE_UI_INSTRUCTIONS);
  expect(modelInstructions(true)).not.toContain(GENERATIVE_UI_INSTRUCTIONS);
});
