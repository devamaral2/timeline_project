/**
 * Os conjuntos fechados do dominio (docs/tdd/novo-banco-de-dados.md). Cada um
 * aparece duas vezes: no codec da coluna (`persistence/database/tables.ts`), para o
 * TypeScript, e no CHECK da migration, para o SQLite.
 */

export const HUMAN_KINDS = ["common", "meal", "sleep", "training"] as const;
/** Os tipos da tarefa: so a tarefa de pessoa mora em `app.db` (o trabalho de agente e do `agents.db`). */
export const TASK_KINDS = HUMAN_KINDS;

/**
 * Os status da tarefa de pessoa (ADR 0047): em aberto, reservada (sem data), feita e cancelada. Sem status, a tarefa e de
 * referencia.
 */
export const HUMAN_STATUSES = ["todo", "reserved", "done", "cancel"] as const;
export const TASK_STATUSES = HUMAN_STATUSES;

/**
 * A escolha da conversa depois que o turno termina: para revisar, revisada ou guardada. Mora em `agent_conversations.meta`
 * (ADR 0038): nao e coluna de `app.db`.
 */
export const SITUATIONS = ["to_review", "reviewed", "bookmarked"] as const;

export const PRIORITIES = ["urgent", "high", "medium", "low"] as const;

export const ARTIFACT_TYPES = [
  "text", "news", "email_summary", "whatsapp_summary", "youtube_transcript", "web_page", "food", "sleep", "training", "workout",
  "walking_running", "treadmill", "free_training", "custom", "skill", "agent", "router",
] as const;
/** Os unicos tipos que podem nao ter dono. */
export const GLOBAL_ARTIFACT_TYPES = ["food", "workout"] as const;

export const TASK_TASK_RELATIONS = ["generates", "updates", "deletes", "step", "subtask", "follow_up"] as const;
/** A hierarquia entre tarefas: da tarefa principal para a subtarefa. Cada tarefa tem no maximo uma principal. */
export const SUBTASK_RELATION = "subtask" as const satisfies (typeof TASK_TASK_RELATIONS)[number];
export const TASK_ARTIFACT_RELATIONS = ["creates", "updates", "uses", "deletes"] as const;
export const ARTIFACT_ARTIFACT_RELATIONS = ["derives"] as const;

export const RECURRENCE_FREQS = ["daily", "weekly", "monthly", "yearly"] as const;

export type HumanTaskKind = (typeof HUMAN_KINDS)[number];
export type TaskKind = (typeof TASK_KINDS)[number];
export type HumanTaskStatus = (typeof HUMAN_STATUSES)[number];
export type TaskStatus = (typeof TASK_STATUSES)[number];
export type Situation = (typeof SITUATIONS)[number];
export type TaskPriority = (typeof PRIORITIES)[number];
export type ArtifactType = (typeof ARTIFACT_TYPES)[number];
export type TaskTaskRelationKind = (typeof TASK_TASK_RELATIONS)[number];
export type TaskArtifactRelationKind = (typeof TASK_ARTIFACT_RELATIONS)[number];
