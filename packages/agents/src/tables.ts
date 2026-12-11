import { c, defineTable } from "@repo/sqlite";

export const RUN_STATUSES = ["queued", "running", "succeeded", "failed", "cancelled"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];
export const JOB_STATUSES = RUN_STATUSES;
export type JobStatus = RunStatus;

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
  payload: c.json(),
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
  fencingToken: c.integer,
  leaseUntil: c.timestamp.nullable(),
  availableAt: c.timestamp,
  cancelRequested: c.boolean,
  error: c.text.nullable(),
  createdAt: c.timestamp,
  updatedAt: c.timestamp,
  finishedAt: c.timestamp.nullable(),
});
