import { DatabaseSync, loadMigrations, migrateDatabase } from "@repo/sqlite";
import { expect, test } from "vitest";
import { API_MIGRATIONS_DIR } from "../database/api-database";

/**
 * A migration `0016_marca_em_uso_do_projeto` grava em cada projeto a marca que os apps ja desenhavam. Os valores
 * esperados ficam fixos aqui, calculados pela regra que o tema compartilhado tinha (`projectGlyphId` e `projectHueOf`),
 * para o teste sobreviver a remocao dela. Nos nomes com emoji e letras de dois code units, contar por ponto de codigo
 * daria outro glifo e outro matiz.
 */
test("a migration preenche a marca em uso sem mudar o desenho nem a cor de nenhum projeto", () => {
  const migrations = loadMigrations(API_MIGRATIONS_DIR);
  const index = migrations.findIndex((migration) => migration.name.startsWith("0016_"));
  expect(index).toBeGreaterThan(0);
  const db = new DatabaseSync(":memory:");
  migrateDatabase(db, { migrations: migrations.slice(0, index) });

  const before: [id: string, name: string, personal: 0 | 1, glyph: string | null, color: string | null][] = [
    ["01", "diario", 1, null, null],
    ["02", "Casa", 0, null, null],
    ["03", "timeline_project", 0, null, null],
    ["04", "agent-skills", 0, null, null],
    ["05", "Açaí", 0, null, null],
    ["06", "Educação", 0, null, null],
    ["07", "🚀 Foguete", 0, null, null],
    ["08", "Festa 🎉", 0, null, null],
    ["09", "𝔅raid 𝔏ab", 0, null, null],
    ["10", "👩‍🚀🪐", 0, null, null],
    ["11", "um nome de projeto bem comprido, para o hash dar voltas", 0, null, null],
    // Escolhas ja feitas, inteiras ou so de um lado.
    ["12", "Casa Nova", 0, "rocket", "amber"],
    ["13", "braid", 0, "knot", null],
    ["14", "Alfa", 0, null, "neutral"],
    ["15", "outro", 0, null, "teal"],
  ];
  const insert = db.prepare("INSERT INTO projects (id, user_id, name, personal, description, glyph, color) VALUES (?, 'user-1', ?, ?, ?, ?, ?)");
  for (const [id, name, personal, glyph, color] of before) insert.run(id, name, personal, `sobre ${id}`, glyph, color);
  // O `diario` de outra pessoa, com glifo e cor escolhidos.
  db.exec(`INSERT INTO projects (id, user_id, name, personal, glyph, color) VALUES ('16', 'user-2', 'diario', 1, 'sun', 'rose')`);

  migrateDatabase(db, { migrations });

  const after = db.prepare("SELECT id, glyph, glyph_chosen, hue, color, description FROM projects ORDER BY id").all();
  expect(after.map((row) => Object.values(row as object))).toEqual([
    ["01", "wave", 0, null, null, "sobre 01"],
    ["02", "sun", 0, 196, null, "sobre 02"],
    ["03", "sun", 0, 227, null, "sobre 03"],
    ["04", "cluster", 0, 338, null, "sobre 04"],
    ["05", "diamond", 0, 210, null, "sobre 05"],
    ["06", "spark", 0, 303, null, "sobre 06"],
    ["07", "house", 0, 330, null, "sobre 07"],
    ["08", "knot", 0, 172, null, "sobre 08"],
    ["09", "hourglass", 0, 41, null, "sobre 09"],
    ["10", "cluster", 0, 286, null, "sobre 10"],
    ["11", "grid", 0, 7, null, "sobre 11"],
    ["12", "rocket", 1, 77, "amber", "sobre 12"],
    ["13", "knot", 1, 4, null, "sobre 13"],
    ["14", "knot", 0, null, "neutral", "sobre 14"],
    ["15", "target", 0, 185, "teal", "sobre 15"],
    ["16", "sun", 1, 345, "rose", ""],
  ]);
  expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);

  // Dali em diante o banco recusa projeto sem glifo e marca fora do catalogo.
  db.exec("PRAGMA foreign_keys = ON");
  expect(() => db.exec("INSERT INTO projects (id, user_id, name) VALUES ('17', 'user-1', 'Sem marca')")).toThrow(/NOT NULL.*projects\.glyph/);
  expect(() => db.exec("UPDATE projects SET glyph = 'inexistente' WHERE id = '02'")).toThrow(/FOREIGN KEY/);
  expect(() => db.exec("UPDATE projects SET color = 'red' WHERE id = '02'")).toThrow(/FOREIGN KEY/);
  expect(() => db.exec("UPDATE projects SET hue = 360 WHERE id = '02'")).toThrow(/CHECK/);
});
