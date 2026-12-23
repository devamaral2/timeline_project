import { createParser } from "@openuidev/lang-core";
import { describe, expect, it } from "vitest";
import { splitAnswer } from "./answer";
import { components } from "./components";
import { PROMPT_EXAMPLE, USE_CASES } from "./examples";
import { GENERATIVE_UI_INSTRUCTIONS, specLibrary } from "./prompt";

const parser = createParser(specLibrary.toJSONSchema(), specLibrary.root);

/** O programa de uma resposta de exemplo, que precisa ter texto antes e um bloco fechado. */
function programOf(answer: string): string {
  const parts = splitAnswer(answer);
  expect(parts.map((part) => part.kind)).toEqual(["text", "ui"]);
  expect(parts[1].closed).toBe(true);
  return parts[1].source;
}

describe("o prompt e a biblioteca falam a mesma lingua", () => {
  it("o prompt lista a assinatura de todo componente, sem tipo desconhecido", () => {
    for (const name of Object.keys(components)) expect(GENERATIVE_UI_INSTRUCTIONS).toContain(`- ${name}(`);
    expect(GENERATIVE_UI_INSTRUCTIONS).not.toMatch(/\bany\b/);
  });

  it.each([["exemplo do prompt", PROMPT_EXAMPLE], ...USE_CASES.map((useCase) => [useCase.title, useCase.answer])])("%s: le sem erro nem sobra", (_title, answer) => {
    const result = parser.parse(programOf(answer));
    expect(result.root?.typeName).toBe("Panel");
    expect(result.meta.errors).toEqual([]);
    expect(result.meta.unresolved).toEqual([]);
    expect(result.meta.orphaned).toEqual([]);
  });

  it("um componente que nao existe vira erro e nao derruba o resto", () => {
    const result = parser.parse('root = Panel([a, b])\na = Text("fica")\nb = Image("https://x.test/a.png")');
    expect(result.meta.errors.map((error) => error.code)).toEqual(["unknown-component"]);
    expect(result.root?.typeName).toBe("Panel");
  });

  it("um horario aceita o tipo da tarefa comum, o nome que o agente ja usa", () => {
    expect(parser.parse('root = Panel([Schedule([ScheduleItem("10:00", "Reunião", "common")])])').meta.errors).toEqual([]);
  });
});
