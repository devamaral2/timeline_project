import { APP_SKILL_NAMES, MAX_INSTALLED_SKILLS } from "@repo/contracts";
import { ulid } from "ulid";
import type { PersonSkill, PersonSkillStore, PersonSkillWithFiles } from "./person-skill-store";
import { SkillError, SkillNotFoundError } from "./skill.errors";

/** A mesma pasta do mesmo repositorio e a mesma skill, em qualquer versao. */
export const sameSkill = (left: Pick<PersonSkill, "source" | "path">, right: Pick<PersonSkill, "source" | "path">): boolean =>
  left.source.toLowerCase() === right.source.toLowerCase() && left.path === right.path;

/** Instala, ou troca pela versao nova a que ja estava: o id fica, e os agentes que a usam seguem com ela. */
export function installPersonSkill(store: PersonSkillStore, userId: string, skill: Omit<PersonSkillWithFiles, "id">): Promise<PersonSkill> {
  return store.save(userId, (current) => {
    const previous = current.find((entry) => sameSkill(entry, skill));
    // O agente chama a skill pelo nome: duas com o mesmo, e uma delas sumiria calada.
    const taken = APP_SKILL_NAMES.includes(skill.name) || current.some((entry) => entry !== previous && entry.name === skill.name);
    if (taken) throw new SkillError("skill_name_taken");
    if (!previous && current.length >= MAX_INSTALLED_SKILLS) throw new SkillError("skill_limit_reached");
    return { ...skill, id: previous?.id ?? ulid() };
  });
}

/** Apaga a skill e os textos. O id nunca volta: o agente que a usava so deixa de te-la. */
export async function removePersonSkill(store: PersonSkillStore, userId: string, id: string): Promise<void> {
  if (!(await store.remove(userId, id))) throw new SkillNotFoundError();
}
