import { DatabaseSync, loadMigrations, migrateDatabase } from "@repo/sqlite";
import { describe, expect, test } from "vitest";
import { APP_MIGRATIONS_DIR } from "../database/app-database";

const CUSTOM_APIS = "0043_apis_personalizadas.sql";

describe("a migration que troca Outros provedores pelas APIs personalizadas", () => {
  test("o que ja estava cadastrado segue com o id, o endereco e a ordem dos modelos, com os numeros padrao", () => {
    const migrations = loadMigrations(APP_MIGRATIONS_DIR);
    const index = migrations.findIndex((migration) => migration.name === CUSTOM_APIS);
    expect(index).toBeGreaterThan(0);
    const db = new DatabaseSync(":memory:");
    migrateDatabase(db, { migrations: migrations.slice(0, index) });
    db.prepare("INSERT INTO custom_providers (id, user_id, name, base_url, models, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
      "custom-01kdhq", "ana", "Exemplo", "https://models.exemplo.com/v1", JSON.stringify([{ id: "b", name: "Modelo B" }, { id: "a", name: "a" }]), "2026-12-28T00:00:00.000Z", "2026-12-28T01:00:00.000Z",
    );

    migrateDatabase(db, { migrations });

    const numbers = { reasoning: false, images: false, contextWindow: 128_000, maxTokens: 16_384 };
    const [row, ...others] = db.prepare("SELECT * FROM custom_providers").all() as Record<string, unknown>[];
    expect(others).toEqual([]);
    expect({ ...row, models: JSON.parse(String(row?.models)) }).toEqual({
      id: "custom-01kdhq", user_id: "ana", name: "Exemplo", base_url: "https://models.exemplo.com/v1", api: "openai-completions", auth_header: 1,
      models: [{ id: "b", name: "Modelo B", ...numbers }, { id: "a", name: "a", ...numbers }],
      created_at: "2026-12-28T00:00:00.000Z", updated_at: "2026-12-28T01:00:00.000Z",
    });
    expect(() => db.exec("UPDATE custom_providers SET base_url = 'https://outro.exemplo.com'")).toThrow(/never change/);
  });
});
