import { resolve } from "node:path";
import { DEFAULT_CANCEL_POLL_MS, DEFAULT_LEASE_MS } from "./store-context";

/** A raiz do monorepo, a partir de `src` ou de `dist`. */
const MONOREPO_ROOT = resolve(__dirname, "../../..");

/**
 * O arquivo SQLite dos agentes (`agents.db`). Sem valor, `.data/agents.sqlite` na raiz do monorepo: cada worktree tem
 * o seu, como o banco da API. Um caminho relativo vale a partir da raiz.
 */
export function agentsDatabasePath(source: Record<string, string | undefined> = process.env): string {
  const value = source.AGENTS_DATABASE_PATH;
  return resolve(MONOREPO_ROOT, value === undefined || value === "" ? ".data/agents.sqlite" : value);
}

/** O lease de cada job pego: `WORKER_AGENTS_LEASE_MS`, o mesmo valor do worker. */
export function agentsLeaseMs(source: Record<string, string | undefined> = process.env): number {
  const raw = source.WORKER_AGENTS_LEASE_MS;
  if (raw === undefined || raw === "") return DEFAULT_LEASE_MS;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`WORKER_AGENTS_LEASE_MS precisa ser um inteiro positivo (recebi "${raw}")`);
  }
  return value;
}

/**
 * De quanto em quanto tempo o worker olha o pedido de cancelamento dos jobs que roda: `WORKER_AGENTS_CANCEL_POLL_MS`
 * (2000 por padrao), independente do lease. A API o le tambem, o mesmo valor do worker: a resposta do cancelar diz essa
 * latencia (`maxLatencyMs`).
 */
export function agentsCancelPollMs(source: Record<string, string | undefined> = process.env): number {
  const raw = source.WORKER_AGENTS_CANCEL_POLL_MS;
  if (raw === undefined || raw === "") return DEFAULT_CANCEL_POLL_MS;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`WORKER_AGENTS_CANCEL_POLL_MS precisa ser um inteiro positivo (recebi "${raw}")`);
  }
  return value;
}
