import {
  APP_SKILL_NAMES, isCreatedSkill, MAX_INSTALLED_SKILLS, SKILL_MAIN_FILE, skillFileText, skillText, type SkillTextInput, skillTextProblems,
} from "@repo/contracts";
import { ulid } from "ulid";
import type { PersonSkill, PersonSkillStore, PersonSkillWithFiles } from "./person-skill-store";
import { SkillError, SkillNotFoundError } from "./skill.errors";

/** A mesma pasta do mesmo repositorio e a mesma skill, em qualquer versao. */
export const sameSkill = (left: Pick<PersonSkill, "source" | "path">, right: Pick<PersonSkill, "source" | "path">): boolean =>
  left.source.toLowerCase() === right.source.toLowerCase() && left.path === right.path;

type NewSkill = Omit<PersonSkillWithFiles, "id">;

/** A skill no lugar da `previous`, com o id dela, ou como mais uma. */
function placed(skill: NewSkill, previous: PersonSkill | undefined, current: readonly PersonSkill[]): PersonSkillWithFiles {
  // O agente chama a skill pelo nome: duas com o mesmo, e uma delas sumiria calada.
  const taken = APP_SKILL_NAMES.includes(skill.name) || current.some((entry) => entry !== previous && entry.name === skill.name);
  if (taken) throw new SkillError("skill_name_taken");
  if (!previous && current.length >= MAX_INSTALLED_SKILLS) throw new SkillError("skill_limit_reached");
  return { ...skill, id: previous?.id ?? ulid() };
}

/** Instala, ou troca pela versao nova a que ja estava: o id fica, e os agentes que a usam seguem com ela. */
export function installPersonSkill(store: PersonSkillStore, userId: string, skill: NewSkill): Promise<PersonSkill> {
  return store.save(userId, (current) => placed(skill, current.find((entry) => sameSkill(entry, skill)), current));
}

/** A skill que a pessoa escreveu (ADR 0110), pronta para guardar: sem repositorio nem versao, e so com o `SKILL.md`. */
export function writtenSkill(input: SkillTextInput): NewSkill {
  const text = skillText(input);
  const [problem] = Object.values(skillTextProblems(text));
  if (problem) throw new SkillError(problem);
  return {
    name: text.name, description: text.description, source: "", path: "", commit: "", tree: "", onlyWhenAsked: false, needsComputer: false,
    files: { [SKILL_MAIN_FILE]: skillFileText(text) },
  };
}

/** Sempre mais uma: as criadas nao tem repositorio, entao `sameSkill` diria que sao todas a mesma. */
export function createPersonSkill(store: PersonSkillStore, userId: string, skill: NewSkill): Promise<PersonSkill> {
  return store.save(userId, (current) => placed(skill, undefined, current));
}

/** Troca o texto de uma criada, e o nome se mudou. O id fica: os agentes que a usam passam a ler o texto novo. */
export function updatePersonSkill(store: PersonSkillStore, userId: string, id: string, skill: NewSkill): Promise<PersonSkill> {
  return store.save(userId, (current) => {
    const previous = current.find((entry) => entry.id === id);
    if (!previous) throw new SkillNotFoundError();
    if (!isCreatedSkill(previous)) throw new SkillError("skill_not_editable");
    return placed(skill, previous, current);
  });
}

/** Apaga a skill e os textos. O id nunca volta: o agente que a usava so deixa de te-la. */
export async function removePersonSkill(store: PersonSkillStore, userId: string, id: string): Promise<void> {
  if (!(await store.remove(userId, id))) throw new SkillNotFoundError();
}
