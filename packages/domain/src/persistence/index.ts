/**
 * A persistencia SQLite de `app.db`: as tabelas, os repositorios e as consultas de tarefas, artefatos e projetos.
 * Fica fora da entrada `@repo/domain` para que o modelo (entidades, regras e portas) nao puxe o banco.
 */
export * from "./agent-batch/sqlite-entity-batch-writer";
export * from "./agent-runs/sqlite-created-by-run.query";
export * from "./agent-sql/agent-sql-sandbox";
export * from "./agent-sql/logical-schema";
export * from "./agent-sql/sql-policy";
export * from "./agent-sql/sqlite-scoped-sql.query";
export * from "./artifacts/mappers/artifact-row.mapper";
export * from "./artifacts/mappers/custom-type-row.mapper";
export * from "./artifacts/queries/sqlite-artifact-task-link.query";
export * from "./artifacts/repositories/food-generation";
export * from "./artifacts/repositories/sqlite-artifact.repository";
export * from "./artifacts/repositories/sqlite-custom-type.repository";
export * from "./artifacts/sqlite-workout.catalog";
export * from "./custom-providers/sqlite-custom-provider.store";
export * from "./database/app-database";
export { sqlList } from "./database/schema/sets";
export * from "./database/tables";
export * from "./external-writes/sqlite-write-permission.store";
export * from "./external-writes/sqlite-write-request.store";
export * from "./idempotency/sqlite-idempotency.store";
export * from "./model-preferences/sqlite-model-preference.store";
export * from "./machines/sqlite-machine.store";
export * from "./machines/sqlite-machine-order.store";
export * from "./person-agents/sqlite-person-agent.store";
export * from "./skills/sqlite-person-skill.store";
export * from "./projects/insert-project";
export * from "./projects/project-mark-rows";
export * from "./projects/resolve-project";
export * from "./projects/sqlite-project-mark-catalog.query";
export * from "./projects/sqlite-project.query";
export * from "./projects/sqlite-project.repository";
export * from "./recurrences/mappers/occurrence-columns";
export * from "./recurrences/mappers/recurrence-row.mapper";
export * from "./recurrences/repositories/sqlite-recurrence.repository";
export * from "./shared/classify-update-failure";
export * from "./shared/tx";
export * from "./shared/upsert-tag-ids";
export * from "./transcription/sqlite-transcription-request.planner";
export * from "./tasks/mappers/task-row.mapper";
export * from "./tasks/queries/agenda-cursor";
export * from "./tasks/queries/sqlite-task-card.query";
export * from "./tasks/repositories/sqlite-tag.repository";
export * from "./tasks/repositories/sqlite-task.repository";
export * from "./tasks/repositories/task-relations";
export * from "./vault/sqlite-vault-key.store";
