/**
 * O motor de skills do repositório (issue #336): o inventário canônico de `.agents/skills`
 * e o CLI que o expõe. O CLI é a interface pública; `runCli` é o único ponto de entrada e
 * é o que os testes exercitam.
 */
export { type CliContext, runCli, USAGE } from "./cli";
export {
  METADATA_FILE,
  readInventory,
  SKILL_FILE,
  SKILLS_DIRECTORY,
  type SkillEntry,
  type SkillProblem,
} from "./inventory";
