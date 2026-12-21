import { existsSync, linkSync, renameSync, rmSync } from "node:fs";
import { SqliteDatabase } from "./database";
import { MigrationError, migrateDatabase, pendingMigrations, type Migration } from "./migrate";

export interface OpenMigratedOptions {
  migrations: readonly Migration[];
  /** O banco em memoria dos testes de unidade: um escritor so e nenhuma copia. */
  memory?: boolean;
  /** Onde contar a copia e as migrations aplicadas. */
  log?: (message: string) => void;
}

/**
 * Uma migration que falha e tentada a cada subida do pod, e o disco nao aguenta uma copia por tentativa: ficam a da
 * primeira (`<base>.sqlite`), que nunca e sobrescrita, e a da ultima (`<base>-ultima.sqlite`). A copia nasce num
 * arquivo do proprio processo, porque o servidor e um CLI podem abrir o banco juntos e uma copia interrompida nao pode
 * passar por boa.
 */
function writeCopy(database: SqliteDatabase, base: string): string {
  const initial = `${base}.sqlite`;
  const retry = existsSync(initial);
  const partial = `${base}.${process.pid}.parcial`;
  rmSync(partial, { force: true });
  try {
    database.handle.prepare("VACUUM INTO ?").run(partial);
    if (retry) {
      renameSync(partial, `${base}-ultima.sqlite`);
      return `${base}-ultima.sqlite`;
    }
    try {
      // `link` publica de uma vez e falha se o arquivo ja existe: outro processo guardou a dele antes, e ela vale.
      linkSync(partial, initial);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    return initial;
  } finally {
    rmSync(partial, { force: true });
  }
}

/**
 * Abre o arquivo e aplica as migrations pendentes antes de devolver o banco (ADR 0024). Antes de mudar um schema que
 * ja tem historico, guarda uma copia consistente ao lado do arquivo (`<arquivo>.antes-de-<migration>.sqlite`).
 */
export function openMigratedDatabase(path: string, options: OpenMigratedOptions): SqliteDatabase {
  const database = SqliteDatabase.open(path, { memory: options.memory });
  try {
    const applied = migrateDatabase(database.handle, {
      migrations: options.migrations,
      beforeApply: (pending) => {
        if (options.memory) return;
        const { count } = database.handle.prepare("SELECT count(*) AS count FROM schema_migrations").get() as {
          count: number;
        };
        if (count === 0) return;
        const [first] = pending;
        if (!first) throw new Error("beforeApply foi chamado sem migrations pendentes");
        const base = `${path}.antes-de-${first.name.replace(/\.sql$/, "")}`;
        const target = writeCopy(database, base);
        options.log?.(`Copia do banco antes das migrations: ${target}`);
      },
    });
    if (applied.length > 0) options.log?.(`Migrations aplicadas: ${applied.join(", ")}`);
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}

export interface OpenUpToDateOptions {
  migrations: readonly Migration[];
}

/**
 * Abre um banco que outro passo ja migrou (`scripts/db/migrate.cjs`, antes de subir os processos) e nao aplica nada: recusa o
 * arquivo que nao existe, o que tem migration pendente, o de um build mais novo e o de migration editada.
 */
export function openUpToDateDatabase(path: string, options: OpenUpToDateOptions): SqliteDatabase {
  // `SqliteDatabase.open` criaria o arquivo.
  if (!existsSync(path)) throw new MigrationError(`The database ${path} does not exist; run the migrations first.`);
  const database = SqliteDatabase.open(path);
  try {
    const pending = pendingMigrations(database.handle, options.migrations);
    if (pending.length > 0) {
      const names = pending.map((migration) => migration.name).join(", ");
      throw new MigrationError(`The database ${path} has pending migrations (${names}); run them first.`);
    }
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}
