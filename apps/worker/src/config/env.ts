import { agentsDatabasePath } from "@repo/agents/store";
import { DEPLOY_SWEEP_INTERVAL_MS } from "@repo/domain";
import { appDatabasePath } from "@repo/domain/persistence";

export interface WorkerEnv {
  /** `app.db` (o `api.sqlite`): `API_DATABASE_PATH`, o mesmo valor da API. */
  appDatabasePath: string;
  /** `agents.db`: `AGENTS_DATABASE_PATH`. */
  agentsDatabasePath: string;
  /** De quanto em quanto tempo o laco dos agentes olha a fila. */
  agentsPollMs: number;
  agentsConcurrency: number;
  /** O lease de cada job pego; o batimento (e o cancelamento vindo de outro processo) e um terco dele. */
  agentsLeaseMs: number;
  deploySweepMs: number;
}

type Source = Record<string, string | undefined>;

function positiveInteger(source: Source, key: string, fallback: number): number {
  const raw = source[key];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${key} precisa ser um inteiro positivo (recebi "${raw}")`);
  return value;
}

/** Le o ambiente do worker. Um valor que nao vale derruba a subida: um intervalo errado nao pode passar calado. */
export function getWorkerEnv(source: Source = process.env): WorkerEnv {
  return {
    appDatabasePath: appDatabasePath(source),
    agentsDatabasePath: agentsDatabasePath(source),
    agentsPollMs: positiveInteger(source, "WORKER_AGENTS_POLL_MS", 500),
    agentsConcurrency: positiveInteger(source, "WORKER_AGENTS_CONCURRENCY", 4),
    agentsLeaseMs: positiveInteger(source, "WORKER_AGENTS_LEASE_MS", 60_000),
    deploySweepMs: positiveInteger(source, "WORKER_DEPLOY_SWEEP_MS", DEPLOY_SWEEP_INTERVAL_MS),
  };
}
