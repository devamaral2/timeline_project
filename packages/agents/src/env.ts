import { resolve } from "node:path";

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
