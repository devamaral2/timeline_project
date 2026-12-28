import type { InstalledSkillDto } from "@repo/contracts";
import { expect, test } from "vitest";
import { NEW_DRAFT } from "./form";
import { installNotice, skillAction, skillErrorText, skillWarnings, withInstalled } from "./skills";

const skill = (needsComputer = false): InstalledSkillDto => ({ id: "s1", name: "pdf", description: "d", source: "a/b", url: "u", onlyWhenAsked: false, needsComputer });

test("a skill nova entra ligada no agente aberto; a atualizada e a que ele não pode usar, não", () => {
  expect(withInstalled(NEW_DRAFT, { skill: skill(), skippedFiles: 0 }, "new").skills).toEqual(["s1"]);
  expect(withInstalled(NEW_DRAFT, { skill: skill(), skippedFiles: 0 }, "update")).toBe(NEW_DRAFT);
  expect(withInstalled(NEW_DRAFT, { skill: skill(true), skippedFiles: 0 }, "new")).toBe(NEW_DRAFT);
  expect(withInstalled({ ...NEW_DRAFT, access: "coder" }, { skill: skill(true), skippedFiles: 0 }, "new").skills).toEqual(["s1"]);
});

test("o aviso diz o que aconteceu com a skill", () => {
  expect(installNotice("organizador", { skill: skill(), skippedFiles: 0 }, "new")).toBe("pdf instalada e ligada neste agente. Salve o agente para valer.");
  expect(installNotice("organizador", { skill: skill(true), skippedFiles: 0 }, "new")).toContain("só aparece em agentes que usam os arquivos do container");
  expect(installNotice("organizador", { skill: skill(), skippedFiles: 2 }, "update")).toBe("pdf atualizada. Arquivos deixados de fora por serem imagem ou grandes demais: 2.");
});

test("só a nova e a que mudou têm botão, e as ressalvas vêm da própria skill", () => {
  expect((["new", "installed", "update", "app"] as const).filter((state) => skillAction(state).installs)).toEqual(["new", "update"]);
  expect(skillWarnings({ needsComputer: true, onlyWhenAsked: true })).toHaveLength(2);
  expect(skillWarnings({ needsComputer: false, onlyWhenAsked: false })).toEqual([]);
});

test("a recusa conhecida tem o texto dela; o resto, um só", () => {
  expect(skillErrorText("skill_github_busy")).toBe("O GitHub pediu para esperar. Tente de novo em alguns minutos.");
  expect(skillErrorText("toString")).toBe("Não deu certo. Tente de novo.");
  expect(skillErrorText(undefined)).toBe("Não deu certo. Tente de novo.");
});
