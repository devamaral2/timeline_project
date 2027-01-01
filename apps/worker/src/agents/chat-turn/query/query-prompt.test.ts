import { GENERATIVE_UI_INSTRUCTIONS } from "@repo/generative-ui";
import { expect, test } from "vitest";
import { queryInstructions, queryPrompt } from "./query-prompt";

const now = new Date("2027-01-01T12:00:00.000Z");

test("um modelo de janela pequena recebe os dias contados e a receita de filtrar um dia, e nao as telas", () => {
  expect(queryInstructions(true)).toContain("started_on = 'AAAA-MM-DD'");
  expect(queryInstructions(true)).not.toContain(GENERATIVE_UI_INSTRUCTIONS);
  expect(queryPrompt({ text: "o que tenho amanhã?", history: [], now, small: true }).prompt).toContain("amanhã (sábado) = 2027-01-02");
});

test("os outros modelos seguem com as telas e sem o calendario", () => {
  expect(queryInstructions()).toContain(GENERATIVE_UI_INSTRUCTIONS);
  expect(queryPrompt({ text: "o que tenho amanhã?", history: [], now }).prompt).not.toContain("Calendário");
});
