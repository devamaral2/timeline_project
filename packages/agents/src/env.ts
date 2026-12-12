import { resolve } from "node:path";
import { DEFAULT_LEASE_MS } from "./store-context";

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

/**
 * O lease de cada job pego: `WORKER_AGENTS_LEASE_MS`, o mesmo valor do worker. A API o le tambem, porque o cancelamento
 * entre processos so chega no batimento do lease (um terco dele) e a resposta do cancelar diz essa latencia.
 */
export function agentsLeaseMs(source: Record<string, string | undefined> = process.env): number {
  const raw = source.WORKER_AGENTS_LEASE_MS;
  if (raw === undefined || raw === "") return DEFAULT_LEASE_MS;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`WORKER_AGENTS_LEASE_MS precisa ser um inteiro positivo (recebi "${raw}")`);
  }
  return value;
}
