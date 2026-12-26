import { existsSync, linkSync, readdirSync, renameSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { SqliteDatabase } from "./database";
import { MigrationError, migrateDatabase, pendingMigrations, type Migration } from "./migrate";
import { createPrivateFile, type PermissionLog } from "./permissions";

export interface OpenMigratedOptions {
  migrations: readonly Migration[];
  /** O banco em memoria dos testes de unidade: um escritor so e nenhuma copia. */
  memory?: boolean;
  /** Onde contar a copia, as migrations aplicadas e o arquivo cujo modo nao deu para restringir. */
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
    // Nasce so do dono: `link` e `rename` publicam o mesmo arquivo, com o modo dele.
    createPrivateFile(partial);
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

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

/**
 * Com as migrations aplicadas, as copias de antes delas saem: as desta subida, as de tentativas que falharam e as que
 * ficaram de releases anteriores. O caminho de volta e o backup que o deploy faz antes (docs/runbook/deploy-k3s.md).
 * Fica a copia pela metade de um processo que ainda a esta gravando. Uma copia que nao sai nao impede a abertura.
 */
function removeCopies(path: string, log?: (message: string) => void): void {
  const folder = dirname(path);
  const prefix = `${basename(path)}.antes-de-`;
  try {
    for (const file of readdirSync(folder)) {
      if (!file.startsWith(prefix)) continue;
      const writer = /\.(\d+)\.parcial(-journal)?$/.exec(file)?.[1];
      if (writer ? Number(writer) !== process.pid && isRunning(Number(writer)) : !file.endsWith(".sqlite")) continue;
      rmSync(join(folder, file), { force: true });
      log?.(`Copia de antes das migrations removida: ${join(folder, file)}`);
    }
  } catch (error) {
    (log ?? console.warn)(`Nao deu para remover as copias de antes das migrations em ${folder}: ${String(error)}`);
  }
}

/**
 * Abre o arquivo e aplica as migrations pendentes antes de devolver o banco (ADR 0024). Antes de mudar um schema que
 * ja tem historico, guarda uma copia consistente ao lado do arquivo (`<arquivo>.antes-de-<migration>.sqlite`), que fica
 * se a migration falha e sai quando ela da certo.
 */
export function openMigratedDatabase(path: string, options: OpenMigratedOptions): SqliteDatabase {
  const database = SqliteDatabase.open(path, { memory: options.memory, log: options.log });
  try {
    let hadPending = false;
    const applied = migrateDatabase(database.handle, {
      migrations: options.migrations,
      beforeApply: (pending) => {
        if (options.memory) return;
        hadPending = true;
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
    // Tambem quem chegou depois de outro processo e nao aplicou nada: ele pode ter acabado de gravar uma copia.
    if (hadPending) removeCopies(path, options.log);
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}

export interface OpenUpToDateOptions {
  migrations: readonly Migration[];
  log?: PermissionLog;
}

/**
 * Abre um banco que outro passo ja migrou (`scripts/db/migrate.cjs`, antes de subir os processos) e nao aplica nada: recusa o
 * arquivo que nao existe, o que tem migration pendente, o de um build mais novo e o de migration editada.
 */
export function openUpToDateDatabase(path: string, options: OpenUpToDateOptions): SqliteDatabase {
  // `SqliteDatabase.open` criaria o arquivo.
  if (!existsSync(path)) throw new MigrationError(`The database ${path} does not exist; run the migrations first.`);
  const database = SqliteDatabase.open(path, { log: options.log });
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
