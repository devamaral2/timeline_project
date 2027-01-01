import { expect, test } from "vitest";
import { githubPage, projectCodeText, projectSummaryLine } from "./project-code";

test("a origem do código junta o repositório e os computadores, ou diz que não há", () => {
  const computers = [{ name: "mesa" }, { name: "notebook" }];
  expect(projectCodeText({ repository: "ana/braid", computers })).toBe("ana/braid · Pasta no mesa · Pasta no notebook");
  expect(projectCodeText({ repository: null, computers: [] })).toBe("Sem código ligado");
  expect(githubPage("ana/braid")).toBe("https://github.com/ana/braid");
});

test("a lista mostra a primeira linha escrita da descrição", () => {
  expect(projectSummaryLine({ description: "\n \n  O app.\nResto" })).toBe("O app.");
  expect(projectSummaryLine({ description: "" })).toBe("");
});
