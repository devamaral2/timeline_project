/**
 * O motor de skills do repositório (issue #336): o inventário canônico de `.agents/skills`,
 * a distribuição declarada em `.agents/skills.distribution.json` e o CLI que os expõe.
 * O CLI é a interface pública; `runCli` é o único ponto de entrada e é o que os testes
 * exercitam.
 */
export { type CliContext, runCli, USAGE } from "./cli";
export {
  MCP_DIRECTORY,
  PLUGINS_DIRECTORY,
  PLUGINS_MANIFEST,
  readCatalogFindings,
} from "./catalogs";
export {
  DOCTOR_VERSION,
  type DoctorReport,
  type Finding,
  FINDING_SCOPES,
  type FindingScope,
  readDoctorReport,
  sortFindings,
} from "./doctor";
export { readDriftFindings } from "./drift";
export { readSkillFindings } from "./skill-rules";
export {
  CONTEXT_EXCLUDED,
  CONTEXT_INCLUDED,
  type ContextReason,
  type ContextReasonCode,
  type ContextReport,
  type ContextSkill,
  CONTEXT_VERSION,
  type ProviderContext,
  readContext,
  sortReasons,
} from "./context";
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
  discoveredSkillNames,
  pointsTo,
} from "./inventory";
export {
  globToRegExp,
  isEnabledByOverrides,
  type OverrideVerdict,
  type SkillPaths,
} from "./patterns";
export {
  PI_PROJECT_SETTINGS,
  PI_SKILLS_KEY,
  type PiPatternsPlan,
  type PiPatternsPlanOptions,
  type PiProjectSettings,
  type PiSettingsDocument,
  parsePiSettings,
  planPiPatterns,
  readPiProjectSettings,
  readPiSettingsText,
} from "./settings";
export {
  METADATA_FILE,
  readInventory,
  SKILL_FILE,
  SKILLS_DIRECTORY,
  type SkillEntry,
  type SkillProblem,
} from "./inventory";
export {
  type ClaudeSyncReport,
  declaredSkills,
  type EntryState,
  describeEntry,
  listGeneratedEntries,
  linkTarget,
  PI_PROVIDER,
  type PiSyncReport,
  readSyncManifest,
  serializeSyncManifest,
  SYNC_DIRECTORY,
  SYNC_LINK_PREFIX,
  SYNC_MANIFEST,
  SYNC_MANIFEST_COMMENT,
  SYNC_MANIFEST_FILE,
  SYNC_PROVIDER,
  SYNC_REPORT_VERSION,
  SYNC_VERSION,
  syncClaudeSkills,
  syncSkills,
  type SyncManifest,
  type SyncPreserved,
  type SyncReport,
} from "./sync";
