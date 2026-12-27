import { describe, expect, it } from "vitest";
import { parseSkillFile, skillNameProblems } from "./skill-file";

const file = (...fields: string[]) => parseSkillFile(`---\n${fields.join("\n")}\n---\n\n# Corpo\n`);

describe("ler um SKILL.md", () => {
  it("separa o cabecalho do corpo", () => {
    expect(file("name: pdf", "description: Le PDF.")).toEqual({ name: "pdf", description: "Le PDF.", onlyWhenAsked: false, body: "# Corpo\n" });
    expect(parseSkillFile("# Sem cabecalho")).toBeUndefined();
  });

  it("le a descricao em varias linhas e a que tem aspas dentro, como as da Vercel e do Matt Pocock", () => {
    expect(file("name: agent-desktop", "description: >", "  Operate desktop apps", "  with agent-desktop.")?.description).toBe("Operate desktop apps with agent-desktop.");
    expect(file("name: code-review", 'description: "Asks to \\"review since X\\"."')?.description).toBe('Asks to "review since X".');
  });

  it("a descricao com dois pontos e sem aspas, que nao e YAML valido, ainda se le", () => {
    expect(file("name: x", "description: Use when: the user asks: now", "disable-model-invocation: true")).toMatchObject({ name: "x", description: "Use when: the user asks: now", onlyWhenAsked: true });
  });

  it("diz quando a skill so vale a pedido e de que ferramenta ela precisa", () => {
    expect(file("name: x", "description: y", "disable-model-invocation: true", "requires-tool: desktop_snapshot")).toMatchObject({ onlyWhenAsked: true, requiresTool: "desktop_snapshot" });
  });

  it("um campo que nao e texto conta como vazio", () => {
    expect(file("name: [a, b]", "description: { a: 1 }")).toMatchObject({ name: "", description: "" });
  });
});

describe("o nome de uma skill", () => {
  it("aceita minusculas, numeros e hifens; recusa o resto", () => {
    for (const name of ["pdf", "to-spec", "react19"]) expect(skillNameProblems(name), name).toEqual([]);
    for (const name of ["", "PDF", "a b", "../x", "-a", "a-", "a--b", "x".repeat(65)]) expect(skillNameProblems(name), name).not.toEqual([]);
  });
});
