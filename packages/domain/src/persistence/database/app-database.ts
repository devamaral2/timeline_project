import { resolve } from "node:path";
import {
  loadMigrations,
  openMigratedDatabase,
  openUpToDateDatabase,
  type Migration,
  type SqliteDatabase,
} from "@repo/sqlite";

/**
 * As migrations de `app.db`, em `packages/domain/migrations`. O caminho vale a partir de `src` e de `dist` (os dois
 * ficam um nivel abaixo da raiz do pacote), e a pasta viaja na imagem ao lado do `dist`.
 *
 * `app.db` e o `api.sqlite` de sempre (`API_DATABASE_PATH`): os nomes e os checksums das migrations nao mudaram na
 * mudanca de pasta, entao um banco ja existente nao e visto como "mais novo".
 */
export const APP_MIGRATIONS_DIR = resolve(__dirname, "../../../migrations");

/** A raiz do monorepo, a partir de `src` ou de `dist` (cinco niveis acima de `persistence/database`). */
const MONOREPO_ROOT = resolve(__dirname, "../../../../..");

/**
 * O arquivo SQLite de `app.db`. Sem valor, `.data/api.sqlite` na raiz do monorepo: cada worktree tem o seu. Um caminho
 * relativo vale a partir da raiz. A API e o worker leem o mesmo valor (`API_DATABASE_PATH`).
 */
export function appDatabasePath(source: Record<string, string | undefined> = process.env): string {
  const value = source.API_DATABASE_PATH;
  return resolve(MONOREPO_ROOT, value === undefined || value === "" ? ".data/api.sqlite" : value);
}

export function loadAppMigrations(): Migration[] {
  return loadMigrations(APP_MIGRATIONS_DIR);
}

export interface OpenAppDatabaseOptions {
  migrations?: readonly Migration[];
  /** O banco em memoria dos testes de unidade: um escritor so e nenhum backup. */
  memory?: boolean;
  /** Onde contar a copia e as migrations aplicadas. */
  log?: (message: string) => void;
}

/** Abre `app.db` e aplica as migrations pendentes antes de devolver o banco (ADR 0024). */
export function openAppDatabase(path: string, options: OpenAppDatabaseOptions = {}): SqliteDatabase {
  return openMigratedDatabase(path, {
    migrations: options.migrations ?? loadAppMigrations(),
    memory: options.memory,
    log: options.log,
  });
}

/**
 * Abre `app.db` sem migrar: o processo que nao e o dono do schema (o worker) recusa o arquivo que nao existe, o que
 * tem migration pendente e o de um build mais novo.
 */
export function openUpToDateAppDatabase(path: string): SqliteDatabase {
  return openUpToDateDatabase(path, { migrations: loadAppMigrations() });
}
