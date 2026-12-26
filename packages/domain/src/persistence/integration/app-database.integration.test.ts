import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadMigrations, MigrationError } from "@repo/sqlite";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { APP_MIGRATIONS_DIR, openAppDatabase, openUpToDateAppDatabase } from "../database/app-database";

/** `app.db` aberto por quem e o dono do schema (a API) e por quem so o le (o worker, #350). */
describe("os dois jeitos de abrir app.db", () => {
  let dir: string;
  let path: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "app-database-"));
    path = join(dir, "api.sqlite");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test("o dono migra o arquivo novo e quem so le o abre sem aplicar nada", () => {
    openAppDatabase(path).close();

    const reader = openUpToDateAppDatabase(path);
    const count = reader.handle.prepare("SELECT count(*) AS n FROM schema_migrations").get() as { n: number };
    reader.close();

    expect(count.n).toBe(loadMigrations(APP_MIGRATIONS_DIR).length);
  });

  test("quem so le recusa o arquivo que nao existe e nao o cria", () => {
    expect(() => openUpToDateAppDatabase(path)).toThrow(MigrationError);
    expect(() => openUpToDateAppDatabase(path)).toThrow(/does not exist/);
  });

  test("quem so le recusa o arquivo com migration pendente e nao a aplica", () => {
    const migrations = loadMigrations(APP_MIGRATIONS_DIR);
    openAppDatabase(path, { migrations: migrations.slice(0, -1) }).close();

    expect(() => openUpToDateAppDatabase(path)).toThrow(/pending migrations \(0038_continuacao_dos_pedidos_de_escrita\.sql\)/);

    const owner = openAppDatabase(path);
    owner.close();
    openUpToDateAppDatabase(path).close();
  });
});
