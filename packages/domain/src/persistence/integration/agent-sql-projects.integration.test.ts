import { sql } from "@repo/sqlite";
import { afterAll, beforeAll, expect, test } from "vitest";
import { SqliteScopedSqlQuery } from "../agent-sql/sqlite-scoped-sql.query";
import { createSqliteTestContext, type SqliteTestContext } from "../../testing/sqlite-test-context";

const id = (prefix: string, n: number) => `${prefix}${String(n).padStart(26 - prefix.length, "0")}`;

let ctx: SqliteTestContext;

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  await ctx.db.execute(sql`INSERT INTO projects (id, user_id, name, personal, glyph) VALUES
    (${id("PA", 1)}, 'user-a', 'diario', 1, 'wave'), (${id("PA", 2)}, 'user-a', 'Educação', 0, 'knot'), (${id("PB", 1)}, 'user-b', 'Educação', 0, 'knot')`);
  for (const [n, owner, project, status, name] of [
    [1, "user-a", id("PA", 2), "todo", "Matricular"],
    [2, "user-a", id("PA", 2), "doing", "Estudar"],
    [3, "user-a", id("PA", 2), "done", "Comprar livro"],
    [4, "user-a", id("PA", 2), null, "Aula"],
    [5, "user-a", id("PA", 1), "todo", "Fora do projeto"],
    [6, "user-b", id("PB", 1), "todo", "De outra pessoa"],
  ] as const) {
    await ctx.db.execute(sql`INSERT INTO tasks (id, project_id, user_id, actor, kind, status, name)
      VALUES (${id("AE", n)}, ${project}, ${owner}, 'human', 'common', ${status}, ${name})`);
  }
  await ctx.db.execute(sql`INSERT INTO artifacts (id, user_id, name, type, data, project_id) VALUES
    (${id("AN", 1)}, 'user-a', 'Ementa', 'text', '{"body":"a"}', ${id("PA", 2)}),
    (${id("AN", 2)}, 'user-b', 'Alheia', 'text', '{"body":"b"}', ${id("PB", 1)})`);
}, 60000);

afterAll(async () => {
  await ctx?.stop();
});

const rowsOf = async (text: string) => {
  const outcome = await new SqliteScopedSqlQuery(ctx.db).run({ userId: "user-a", sql: text });
  if (!outcome.ok) throw new Error(outcome.error);
  return outcome.rows;
};

/** "Me mostre todas as tarefas do projeto x que nao estao finalizadas", como o agente de consulta e instruido a fazer. */
test("as tarefas em aberto de um projeto saem pela coluna project, so as da pessoa", async () => {
  const rows = await rowsOf(
    "SELECT name FROM tasks WHERE project = 'Educação' AND status IN ('todo','toDefine','doing','inHold') ORDER BY name",
  );
  expect(rows.flat()).toEqual(["Estudar", "Matricular"]);
});

test("o catalogo de projetos e o projeto do artefato tambem sao consultaveis, sem os de outra pessoa", async () => {
  expect((await rowsOf("SELECT name FROM projects ORDER BY name")).flat()).toEqual(["Educação", "diario"]);
  expect(await rowsOf("SELECT name, project FROM artifacts WHERE project IS NOT NULL")).toEqual([["Ementa", "Educação"]]);
  expect(
    await rowsOf("SELECT p.name, count(t.id) FROM projects p JOIN tasks t ON t.project = p.name GROUP BY p.id ORDER BY p.name"),
  ).toEqual([["Educação", 4], ["diario", 1]]);
});
