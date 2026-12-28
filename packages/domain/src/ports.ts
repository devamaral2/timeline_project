/**
 * Portas de saida do dominio. Vivem aqui, e nao na infraestrutura, para que a
 * persistencia da API possa implementa-las.
 */
export type * from "./tasks/ports/task-repository";
export type * from "./tasks/ports/task-card-query";
export type * from "./tasks/ports/tag-repository";
export type * from "./projects/ports/project-query";
export type * from "./projects/ports/project-repository";
export type * from "./projects/ports/project-mark-catalog-query";
export type * from "./artifacts/ports/artifact-repository";
export type * from "./artifacts/ports/artifact-task-link-query";
export type * from "./artifacts/ports/custom-type-repository";
export type * from "./artifacts/ports/food-generation-repository";
export type * from "./artifacts/ports/food-generation-runs";
export type * from "./artifacts/ports/workout-catalog";
export type * from "./recurrences/ports/recurrence-repository";
export type * from "./agent/ports/scoped-sql-query";
export type * from "./agent/ports/entity-batch-writer";
export type * from "./idempotency/ports/idempotency-store";
export type * from "./external-writes/ports/write-permission-store";
export type * from "./vault/ports/custom-provider-store";
export type * from "./vault/ports/vault-key-store";
export type * from "./vault/ports/model-preference-store";
export type * from "./machines/ports/machine-store";
export type * from "./person-agents/ports/person-agent-store";
export type * from "./agent/ports/created-by-run-query";
export type * from "./agent/ports/transcription-planner";
