import { c, defineTable } from "@repo/sqlite";
import { SCHEDULE_ORIGINS } from "./origin";

/** `awaiting_user` e so da execucao (ADR 0046): o agente parou numa pergunta, e nenhum job a conduz. */
export const RUN_STATUSES = ["queued", "running", "awaiting_user", "succeeded", "failed", "cancelled"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];
/** Os cinco de sempre: a fila nao conhece `awaiting_user`. */
export const JOB_STATUSES = ["queued", "running", "succeeded", "failed", "cancelled"] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const CONVERSATION_KINDS = ["chat", "local"] as const;
export type ConversationKind = (typeof CONVERSATION_KINDS)[number];

export const THREAD_KINDS = ["chat", "local", "run", "routine"] as const;
export type ThreadKind = (typeof THREAD_KINDS)[number];

/**
 * A situacao da thread (ADR 0045): toda thread tem uma e nasce em `awaiting_review`. A coluna ainda aceita nulo so porque a linha
 * antiga o tem (sem migration de dados): o repositorio a le como `awaiting_review`.
 */
export const THREAD_SITUATIONS = ["awaiting_review", "reserved", "routines", "finished"] as const;
export type ThreadSituation = (typeof THREAD_SITUATIONS)[number];

export const TOOLKIT_GUIDE_STATUSES = ["generating", "ready", "failed"] as const;
export type ToolkitGuideStatus = (typeof TOOLKIT_GUIDE_STATUSES)[number];

export const agentsTable = defineTable("agents", {
  id: c.text,
  userId: c.text,
  name: c.text,
  config: c.json(),
  createdAt: c.timestamp,
  updatedAt: c.timestamp,
});

export const runsTable = defineTable("agent_runs", {
  id: c.text,
  userId: c.text,
  agentId: c.text.nullable(),
  kind: c.text,
  projectId: c.text.nullable(),
  status: c.oneOf(RUN_STATUSES),
  phase: c.text.nullable(),
  conversationId: c.text.nullable(),
  threadId: c.text,
  externalKey: c.text.nullable(),
  payload: c.json(),
  meta: c.json<Record<string, unknown>>(),
  result: c.json().nullable(),
  error: c.text.nullable(),
  createdAt: c.timestamp,
  updatedAt: c.timestamp,
  startedAt: c.timestamp.nullable(),
  finishedAt: c.timestamp.nullable(),
});

export const eventsTable = defineTable("agent_run_events", {
  runId: c.text,
  seq: c.integer,
  type: c.text,
  payload: c.json(),
  createdAt: c.timestamp,
});

/** A linha como e inserida: a classe da execucao vai junto, e quem le o log nao a recebe (ADR 0082). */
export const eventsInsertTable = defineTable("agent_run_events", {
  runId: c.text,
  seq: c.integer,
  type: c.text,
  payload: c.json(),
  createdAt: c.timestamp,
  origin: c.text,
});

export const jobsTable = defineTable("agent_jobs", {
  id: c.text,
  runId: c.text,
  userId: c.text,
  kind: c.text,
  payload: c.json(),
  dedupeKey: c.text.nullable(),
  concurrencyKey: c.text.nullable(),
  status: c.oneOf(JOB_STATUSES),
  attempts: c.integer,
  maxAttempts: c.integer,
  interruptions: c.integer,
  maxInterruptions: c.integer,
  fencingToken: c.integer,
  leaseUntil: c.timestamp.nullable(),
  availableAt: c.timestamp,
  cancelRequested: c.boolean,
  systemOwned: c.boolean,
  claimedAt: c.timestamp.nullable(),
  error: c.text.nullable(),
  createdAt: c.timestamp,
  updatedAt: c.timestamp,
  finishedAt: c.timestamp.nullable(),
});

export const conversationsTable = defineTable("agent_conversations", {
  id: c.text,
  userId: c.text,
  kind: c.oneOf(CONVERSATION_KINDS),
  title: c.text.nullable(),
  projectId: c.text.nullable(),
  externalKey: c.text.nullable(),
  meta: c.json<Record<string, unknown>>(),
  createdAt: c.timestamp,
  updatedAt: c.timestamp,
});

export const logStreamsTable = defineTable("agent_run_logs", {
  runId: c.text,
  stream: c.text,
  received: c.integer,
  truncated: c.boolean,
  removedAt: c.timestamp.nullable(),
  createdAt: c.timestamp,
  updatedAt: c.timestamp,
});

export const logChunksTable = defineTable("agent_run_log_chunks", {
  runId: c.text,
  stream: c.text,
  diskOffset: c.integer,
  diskBytes: c.integer,
  text: c.text,
  textBytes: c.integer,
  receivedAt: c.timestamp,
});

export const schedulesTable = defineTable("agent_schedules", {
  agentId: c.text,
  userId: c.text,
  projectId: c.text.nullable(),
  schedule: c.json(),
  nextRunAt: c.timestamp.nullable(),
  enabled: c.boolean,
  retryAt: c.timestamp.nullable(),
  attempt: c.integer,
  lastRunId: c.text.nullable(),
  lastRunAt: c.timestamp.nullable(),
  meta: c.json<Record<string, unknown>>(),
  /** De onde veio o nome e a instrucao (ADR 0082). */
  origin: c.oneOf(SCHEDULE_ORIGINS),
  createdAt: c.timestamp,
  updatedAt: c.timestamp,
});

export const threadsTable = defineTable("agent_threads", {
  id: c.text,
  userId: c.text,
  kind: c.oneOf(THREAD_KINDS),
  title: c.text.nullable(),
  projectId: c.text.nullable(),
  situation: c.oneOf(THREAD_SITUATIONS).nullable(),
  routineAgentId: c.text.nullable(),
  createdAt: c.timestamp,
  updatedAt: c.timestamp,
});

export const composioToolkitGuidesTable = defineTable("composio_toolkit_guides", {
  toolkitSlug: c.text,
  status: c.oneOf(TOOLKIT_GUIDE_STATUSES),
  guideJson: c.json<Record<string, unknown>>().nullable(),
  toolCount: c.integer.nullable(),
  runId: c.text.nullable(),
  error: c.text.nullable(),
  generatedAt: c.text.nullable(),
  updatedAt: c.timestamp,
});

/** De quem e a credencial de um pedido (spec #436): da pessoa, do uso gratis do app ou do administrador. */
export const USAGE_CREDENTIALS = ["own", "free", "admin"] as const;
export type UsageCredential = (typeof USAGE_CREDENTIALS)[number];

export const usageTable = defineTable("agent_usage", {
  runId: c.text,
  userId: c.text,
  kind: c.text,
  credential: c.oneOf(USAGE_CREDENTIALS),
  provider: c.text.nullable(),
  model: c.text.nullable(),
  steps: c.integer,
  createdAt: c.timestamp,
  refundedAt: c.timestamp.nullable(),
  counted: c.boolean,
  covers: c.text.nullable(),
});
