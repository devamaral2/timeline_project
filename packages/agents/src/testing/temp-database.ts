import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SqliteDatabase } from "@repo/sqlite";
import { openAgentsDatabase } from "../database";

export interface TempAgentsDatabase {
  readonly path: string;
  readonly database: SqliteDatabase;
  /** Fecha o banco e apaga a pasta temporaria. */
  cleanup(): void;
}

/** Um `agents.db` de verdade, num arquivo temporario: cada teste abre o seu. */
export function openTempAgentsDatabase(): TempAgentsDatabase {
  const dir = mkdtempSync(join(tmpdir(), "agents-db-"));
  const path = join(dir, "agents.sqlite");
  const database = openAgentsDatabase(path);
  return {
    path,
    database,
    cleanup() {
      database.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
