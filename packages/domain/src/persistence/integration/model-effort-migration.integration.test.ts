import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadMigrations, sql } from "@repo/sqlite";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { APP_MIGRATIONS_DIR, openAppDatabase } from "../database/app-database";
import { SqliteModelPreferenceStore } from "../model-preferences/sqlite-model-preference.store";

const EFFORTS = "0028_esforco_e_chaves_do_padrao.sql";

describe("a migration dos sete niveis de esforco", () => {
  const migrations = loadMigrations(APP_MIGRATIONS_DIR);
  const index = migrations.findIndex((migration) => migration.name === EFFORTS);
  let directory: string;
  let path: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "modelo-padrao-"));
    path = join(directory, "app.db");
  });

  afterEach(() => rmSync(directory, { recursive: true, force: true }));

  test("o padrao que ja existia fica como estava, com as duas chaves desligadas, e passa a aceitar os niveis novos", async () => {
    const before = openAppDatabase(path, { migrations: migrations.slice(0, index) });
    await before.execute(sql`INSERT INTO model_preferences (user_id, default_provider, default_model, default_effort, updated_at)
      VALUES ('user-1', 'anthropic', 'um-modelo', 'max', '2026-12-01T00:00:00.000Z')`);
    before.close();

    const database = openAppDatabase(path);
    const store = new SqliteModelPreferenceStore(database);

    expect(await store.get("user-1")).toEqual({
      provider: "anthropic",
      model: "um-modelo",
      effort: "max",
      updatedAt: new Date("2026-12-01T00:00:00.000Z"),
    });
    for (const effort of ["none", "minimal", "xhigh"] as const) {
      expect((await store.set("user-1", { provider: "anthropic", model: "um-modelo", effort })).effort).toBe(effort);
      expect((await store.get("user-1"))?.effort).toBe(effort);
    }
    database.close();
  });

  test("o padrao guarda a exigencia de nao coletar dados, na primeira gravacao e na troca", async () => {
    const database = openAppDatabase(path);
    const store = new SqliteModelPreferenceStore(database);
    const choice = { provider: "openrouter", model: "um-modelo", effort: "low", noDataCollection: true } as const;

    await store.setIfAbsent("user-1", choice);
    expect(await store.get("user-1")).toEqual({ ...choice, updatedAt: expect.any(Date) });
    await store.set("user-1", { ...choice, noDataCollection: false });
    expect(await store.get("user-1")).not.toHaveProperty("noDataCollection");
    expect(await store.set("user-1", choice)).toMatchObject(choice);
    expect(await store.get("user-1")).toMatchObject(choice);
    database.close();
  });

  test("o padrao guarda o Modo rapido e o Ultracode", async () => {
    const database = openAppDatabase(path);
    const store = new SqliteModelPreferenceStore(database);
    const choice = { provider: "claude_code", model: "um-apelido", effort: "xhigh", fast: true, ultracode: true } as const;

    await store.set("user-1", choice);

    expect(await store.get("user-1")).toEqual({ ...choice, updatedAt: expect.any(Date) });
    database.close();
  });
});
