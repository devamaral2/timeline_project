import { describe, expect, it } from "vitest";
import {
  isCreatedSkill, MAX_SKILL_DESCRIPTION, MAX_SKILL_INSTRUCTIONS, MAX_SKILL_NAME, SKILL_ERROR_MESSAGES, skillName, skillText, type SkillTextInput, skillTextProblems,
} from "./agent-skills";

const text = (changes: Partial<SkillTextInput> = {}): SkillTextInput => ({ name: "notas", description: "Use quando eu pedir.", instructions: "1. Leia.", ...changes });
const problems = (changes: Partial<SkillTextInput>) => skillTextProblems(skillText(text(changes)));

describe("o nome de uma skill escrita pela pessoa", () => {
  it("vira minusculas sem acento, com hifen no lugar do espaco e sem a barra que chama a skill", () => {
    const cases = { "/Notas da Versão": "notas-da-versao", "  React 19 ": "react-19", "a - b": "a-b", "--x--": "x", "// pdf": "pdf", "sau\u0301de": "saude", "---": "", " ": "" };
    for (const [raw, name] of Object.entries(cases)) expect(skillName(raw), raw).toBe(name);
  });

  it("o que nao vira letra, numero ou hifen e recusado, e nao some calado", () => {
    for (const name of ["notas_da_versao", "../x", "a/b", "nota!", "日本", "a\u200bb"]) expect(problems({ name }), name).toEqual({ name: "skill_name_invalid" });
  });
});

describe("o que impede de guardar", () => {
  it("diz tudo de uma vez, um motivo por campo", () => {
    expect(problems({ name: " ", description: "\n", instructions: "\t" })).toEqual({
      name: "skill_name_required", description: "skill_description_required", instructions: "skill_instructions_required",
    });
    expect(problems({})).toEqual({});
  });

  it("os limites valem no texto ja arrumado", () => {
    expect(problems({ name: "x".repeat(MAX_SKILL_NAME), description: `  ${"d".repeat(MAX_SKILL_DESCRIPTION)}  `, instructions: `\n${"i".repeat(MAX_SKILL_INSTRUCTIONS)}\n` })).toEqual({});
    expect(problems({ name: "x".repeat(MAX_SKILL_NAME + 1), description: "d".repeat(MAX_SKILL_DESCRIPTION + 1), instructions: "i".repeat(MAX_SKILL_INSTRUCTIONS + 1) })).toEqual({
      name: "skill_name_too_long", description: "skill_description_too_long", instructions: "skill_instructions_too_long",
    });
    expect(SKILL_ERROR_MESSAGES.skill_instructions_too_long).toBe("As instruções têm no máximo 20.000 caracteres.");
  });
});

it("so a sem repositorio foi escrita pela pessoa", () => {
  expect([isCreatedSkill({ source: "" }), isCreatedSkill({ source: "dono/skills" })]).toEqual([true, false]);
});
