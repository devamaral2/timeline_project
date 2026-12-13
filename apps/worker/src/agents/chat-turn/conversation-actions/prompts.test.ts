import { expect, test } from "vitest";
import { MODEL_INSTRUCTIONS } from "../model/model-prompt";
import { SEND_TO_REVIEW_TOOL, SET_PROJECT_TOOL } from "./conversation-actions";

test("o prompt do modo modelo nao manda mais a pessoa fazer no app o que as ferramentas da conversa fazem", () => {
  expect(MODEL_INSTRUCTIONS).toContain(SET_PROJECT_TOOL);
  expect(MODEL_INSTRUCTIONS).toContain(SEND_TO_REVIEW_TOOL);
  expect(MODEL_INSTRUCTIONS).not.toMatch(/mover esta conversa de projeto/);
});
