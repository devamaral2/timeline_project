import type { PersonSkillWithFiles } from "@repo/domain";
import { cleanForModel } from "../../sensitive-data/sensitive-data";
import { readInstalledFile } from "./read-skill";
import type { Skill } from "./skills";

/**
 * As skills que a pessoa instalou e ligou neste agente (ADR 0096), lidas do `app.db`. O texto e de terceiros: sai limpo como
 * qualquer texto livre dela, e uma skill nunca da ao agente uma ferramenta que ele nao tem.
 */
export function installedSkills(skills: readonly PersonSkillWithFiles[]): Skill[] {
  return skills.map((skill) => ({
    name: skill.name,
    description: cleanForModel(skill.description),
    hasScripts: skill.needsComputer,
    onlyWhenAsked: skill.onlyWhenAsked,
    read: async (path) => cleanForModel(readInstalledFile(skill, path)),
  }));
}
