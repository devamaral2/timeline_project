import {
  APP_SKILL_NAMES, type InstalledSkillDto, type ReadableFileDto, SKILL_ERROR_MESSAGES, SKILL_MAIN_FILE, type SkillErrorCode, skillText, type SkillTextInput, skillTextProblems,
} from "@repo/contracts";
import { splitFrontmatter } from "@/lib/notes/file-text";
import { skillErrorText } from "./skills";
import { AGENT_TEXTS } from "./texts";

/** As regras da tela "Criar skill" (ADR 0110). Funções puras, sem React, para o Android as reproduzir pelas fixtures. */

export const EMPTY_SKILL: SkillTextInput = { name: "", description: "", instructions: "" };

export type SkillTextField = keyof SkillTextInput;
export type SkillTextErrors = Partial<Record<SkillTextField | "form", string>>;

/** A ordem dos campos na tela: o foco vai ao primeiro com erro. */
export const SKILL_TEXT_FIELDS: readonly SkillTextField[] = ["name", "description", "instructions"];

/** O que impede de guardar, antes de perguntar ao servidor; `skillId` é a skill em edição. */
export function skillTextErrors(input: SkillTextInput, skillId: string | null, skills: readonly InstalledSkillDto[]): SkillTextErrors {
  const text = skillText(input);
  const errors: SkillTextErrors = {};
  for (const [field, code] of Object.entries(skillTextProblems(text)) as [SkillTextField, SkillErrorCode][]) errors[field] = SKILL_ERROR_MESSAGES[code];
  const taken = APP_SKILL_NAMES.includes(text.name) || skills.some((skill) => skill.id !== skillId && skill.name === text.name);
  if (!errors.name && taken) errors.name = AGENT_TEXTS.skillTaken(text.name);
  return errors;
}

/** A recusa do servidor ao lado do campo que a causou; a que não é de um campo vai ao pé da tela. */
export function skillTextRefusal(code: string | undefined, name: string): SkillTextErrors {
  if (code === "skill_name_taken") return { name: AGENT_TEXTS.skillTaken(skillText({ ...EMPTY_SKILL, name }).name) };
  const field = SKILL_TEXT_FIELDS.find((entry) => code?.startsWith(`skill_${entry}_`)) ?? "form";
  return { [field]: skillErrorText(code) };
}

/** Os campos de uma skill criada, para editar: as instruções são o arquivo sem o cabeçalho. */
export function writtenText({ name, description }: InstalledSkillDto, files: readonly ReadableFileDto[]): SkillTextInput {
  const main = files.find((file) => file.path === SKILL_MAIN_FILE)?.content ?? "";
  return { name, description, instructions: splitFrontmatter(main).body.trim() };
}
