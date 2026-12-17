import type { RoleCatalog } from "../roles/catalog";
import { ROLE_NAMES } from "../roles/catalog";
import type { SkillCatalog } from "./skills";

/**
 * As skills que cada papel lista, conferidas contra `skills/` (TDD item 5), na partida do servico:
 * - toda skill listada existe, e so uma vez por papel;
 * - **uma skill com `scripts/` so entra em papel que exige o `workspace`** (`requires`): sem o box nao ha onde rodar o script, e
 *   o papel que cai para o `researcher` (`applyRole`) nunca herda uma skill de codigo.
 */
export function assertRoleSkills(roles: RoleCatalog, skills: SkillCatalog): void {
  for (const name of ROLE_NAMES) {
    const role = roles.get(name);
    const seen = new Set<string>();
    for (const skillName of role.skills) {
      const skill = skills.get(skillName);
      if (!skill) {
        const known = skills.list().map((entry) => entry.name).join(", ");
        throw new Error(`The role "${name}" lists the skill "${skillName}", which is not in the skills folder (${known || "empty"})`);
      }
      if (seen.has(skillName)) throw new Error(`The role "${name}" lists the skill "${skillName}" more than once`);
      seen.add(skillName);
      if (skill.hasScripts && !role.requires?.includes("workspace")) {
        throw new Error(`The skill "${skillName}" has a scripts/ folder, so only a role that requires the workspace may list it; the role "${name}" does not`);
      }
    }
  }
}
