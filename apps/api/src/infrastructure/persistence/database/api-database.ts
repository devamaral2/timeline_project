import { Logger } from "../../../common/logger";
import { openAppDatabase, type OpenAppDatabaseOptions } from "@repo/domain/persistence";
import type { SqliteDatabase } from "@repo/sqlite";

export type OpenApiDatabaseOptions = Omit<OpenAppDatabaseOptions, "log">;

/**
 * Abre `app.db` (o `api.sqlite`) e aplica as migrations pendentes antes de devolver o banco (ADR 0024). O schema e as
 * migrations sao de `packages/domain`; aqui so entra o log da API.
 */
export function openApiDatabase(path: string, options: OpenApiDatabaseOptions = {}): SqliteDatabase {
  return openAppDatabase(path, { ...options, log: (message) => new Logger("Database").log(message) });
}
