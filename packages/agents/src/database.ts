import { join } from "node:path";
import {
  loadMigrations,
  openMigratedDatabase,
  openUpToDateDatabase,
  type Migration,
  type SqliteDatabase,
} from "@repo/sqlite";

/** As migrations do `agents.db` ficam ao lado de `src` e de `dist`: o pacote as leva consigo. */
export const AGENTS_MIGRATIONS_DIR = join(__dirname, "..", "migrations");

let cached: Migration[] | undefined;
export function agentsMigrations(): readonly Migration[] {
  cached ??= loadMigrations(AGENTS_MIGRATIONS_DIR);
  return cached;
}

/** Abre o `agents.db` e aplica as migrations pendentes (quem sobe o banco: o worker, antes dos outros processos). */
export function openAgentsDatabase(path: string, log?: (message: string) => void): SqliteDatabase {
  return openMigratedDatabase(path, { migrations: agentsMigrations(), log });
}

/** Abre um `agents.db` que outro passo ja migrou, e recusa o que tem migration pendente ou nao existe. */
export function openUpToDateAgentsDatabase(path: string): SqliteDatabase {
  return openUpToDateDatabase(path, { migrations: agentsMigrations() });
}
