/**
 * O motor de skills do repositório (issue #336): o inventário canônico de `.agents/skills`,
 * a distribuição declarada em `.agents/skills.distribution.json` e o CLI que os expõe.
 * O CLI é a interface pública; `runCli` é o único ponto de entrada e é o que os testes
 * exercitam.
 */
export { type CliContext, runCli, USAGE } from "./cli";
export {
  CONTRACT_COMMENT,
  type Decision,
  decide,
  type Distribution,
  DISTRIBUTION_FILE,
  DISTRIBUTION_VERSION,
  effective,
  emptyDistribution,
  isProvider,
  PROVIDERS,
  PROVIDER_DEFAULTS,
  type Provider,
  readDistribution,
  serializeDistribution,
  writeDistribution,
} from "./distribution";
export {
  METADATA_FILE,
  readInventory,
  SKILL_FILE,
  SKILLS_DIRECTORY,
  type SkillEntry,
  type SkillProblem,
} from "./inventory";
