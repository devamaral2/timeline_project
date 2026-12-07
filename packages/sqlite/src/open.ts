import { existsSync, renameSync, rmSync } from "node:fs";
import { SqliteDatabase } from "./database";
import { migrateDatabase, type Migration } from "./migrate";

export interface OpenMigratedOptions {
  migrations: readonly Migration[];
  /** O banco em memoria dos testes de unidade: um escritor so e nenhuma copia. */
  memory?: boolean;
  /** Onde contar a copia e as migrations aplicadas. */
  log?: (message: string) => void;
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
        // Uma migration que falha e tentada a cada subida do pod, e o disco nao aguenta uma copia por tentativa: ficam a
        // da primeira, que nunca e sobrescrita, e a da ultima. `VACUUM INTO` nao sobrescreve, e uma copia interrompida
        // nao pode passar por boa: grava num arquivo a parte e renomeia.
        const target = existsSync(`${base}.sqlite`) ? `${base}-ultima.sqlite` : `${base}.sqlite`;
        const partial = `${target}.parcial`;
        rmSync(partial, { force: true });
        database.handle.prepare("VACUUM INTO ?").run(partial);
        renameSync(partial, target);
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
