import { type InstalledSkillDto, skillFileText, skillText } from "@repo/contracts";
import { expect, test } from "vitest";
import { EMPTY_SKILL, skillTextErrors, skillTextRefusal, writtenText } from "./written-skills";

const skill = (id: string, name: string): InstalledSkillDto => ({ id, name, description: "d", source: "", url: "", onlyWhenAsked: false, needsComputer: false });
const text = { name: "Notas", description: "Use: sempre", instructions: "1. Leia." };

test("o nome não repete o de uma skill do app nem o de outra da pessoa, mas o dela mesma vale", () => {
  const skills = [skill("s1", "notas")];
  expect(skillTextErrors(text, null, skills)).toEqual({ name: "notas já existe. Escolha outro nome." });
  expect(skillTextErrors(text, "s1", skills)).toEqual({});
  expect(skillTextErrors({ ...text, name: "tdd" }, null, [])).toEqual({ name: "tdd já existe. Escolha outro nome." });
  expect(skillTextErrors(EMPTY_SKILL, null, skills)).toEqual({
    name: "Escreva o nome.", description: "Escreva quando o agente deve usar a skill.", instructions: "Escreva o que o agente faz com esta skill.",
  });
});

test("a recusa do servidor vai ao campo que a causou, e o resto ao pé da tela", () => {
  expect(skillTextRefusal("skill_name_taken", "/Notas")).toEqual({ name: "notas já existe. Escolha outro nome." });
  expect(skillTextRefusal("skill_description_too_long", "x")).toEqual({ description: "A descrição tem no máximo 1.024 caracteres." });
  expect(skillTextRefusal("skill_limit_reached", "x")).toEqual({ form: "Você já tem 50 skills instaladas ou criadas, o máximo permitido." });
  expect(skillTextRefusal(undefined, "x")).toEqual({ form: "Não deu certo. Tente de novo." });
});

test("o que se edita é o que foi escrito, também quando as instruções têm um cabeçalho", () => {
  const written = skillText({ name: "notas", description: 'Diga "oi"', instructions: "---\nname: x\n---\n\nFim" });
  const files = [{ path: "SKILL.md", content: skillFileText(written) }];
  expect(writtenText({ ...skill("s1", "notas"), description: written.description }, files)).toEqual(written);
});
