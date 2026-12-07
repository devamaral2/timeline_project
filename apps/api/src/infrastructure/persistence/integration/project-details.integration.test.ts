import { ulid } from "ulid";
import { sql } from "@repo/sqlite";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { ProjectNotFoundError, Task } from "../../../domain";
import { SqliteProjectQuery } from "../projects/sqlite-project.query";
import { SqliteProjectRepository } from "../projects/sqlite-project.repository";
import { SqliteTaskCardQuery } from "../tasks/queries/sqlite-task-card.query";
import { SqliteTaskRepository } from "../tasks/repositories/sqlite-task.repository";
import { USER, OTHER_USER } from "../testing/fixtures";
import { createSqliteTestContext, type SqliteTestContext } from "../testing/sqlite-test-context";

/** Os detalhes do projeto: a descricao e as tarefas dele. */
describe("os detalhes do projeto", () => {
  let ctx: SqliteTestContext;
  let tasks: SqliteTaskRepository;
  let cards: SqliteTaskCardQuery;
  let projects: SqliteProjectRepository;
  let query: SqliteProjectQuery;

  beforeAll(async () => {
    ctx = await createSqliteTestContext();
    tasks = new SqliteTaskRepository(ctx.db);
    cards = new SqliteTaskCardQuery(ctx.db);
    projects = new SqliteProjectRepository(ctx.db);
    query = new SqliteProjectQuery(ctx.db);
  }, 60000);
  beforeEach(async () => {
    await ctx.reset();
  });
  afterAll(async () => {
    await ctx?.stop();
  });

  /** Uma tarefa no projeto, com a ultima mexida num instante escolhido. */
  const taskIn = async (projectId: string, name: string, minute: number, status: "todo" | undefined = "todo") => {
    const task = Task.create({ userId: USER, name, status, projectId });
    await tasks.save(task);
    await ctx.db.execute(sql`UPDATE tasks SET created_at = ${new Date(Date.UTC(2026, 10, 1))}, updated_at = ${new Date(Date.UTC(2026, 10, 1, 12, minute))} WHERE id = ${task.id}`);
    return task.id;
  };

  test("a descricao, o glifo e a cor nascem padrao, trocam em separado ou juntos, e voltam ao automatico", async () => {
    const automatic = { glyph: "sun", hue: 196 };
    const { id } = await projects.create(USER, "Casa");
    expect(await query.find(USER, id)).toMatchObject({ name: "Casa", description: "", ...automatic, glyphChosen: false, automatic });
    expect(await query.find(USER, id)).not.toHaveProperty("color");

    expect(await projects.update(USER, id, { description: "A reforma." })).toMatchObject({ description: "A reforma." });
    expect(await projects.update(USER, id, { glyph: "house", color: "amber" })).toMatchObject({
      description: "A reforma.",
      glyph: "house",
      color: "amber",
    });

    const taskId = await taskIn(id, "Trocar janela", 1);
    expect(await query.list(USER)).toEqual(
      expect.arrayContaining([expect.objectContaining({ id, glyph: "house", color: "amber" })]),
    );
    expect((await query.byIds([id])).get(id)).toMatchObject({ id, glyph: "house", color: "amber" });
    expect((await query.ofTasks([taskId])).get(taskId)).toMatchObject({ id, glyph: "house", color: "amber" });

    const reset = await projects.update(USER, id, { glyph: null, color: null });
    expect(reset).toMatchObject({ description: "A reforma.", ...automatic, glyphChosen: false, automatic });
    expect(reset).not.toHaveProperty("color");

    expect(await query.find(OTHER_USER, id)).toBeUndefined();
    await expect(projects.update(OTHER_USER, id, { description: "x" })).rejects.toThrow(ProjectNotFoundError);
    expect(await query.find(USER, id)).toMatchObject({ description: "A reforma." });
  });

  test("traz so as vivas do projeto, com e sem status, da mexida mais recentemente, e o total alem do limite", async () => {
    const casa = (await projects.create(USER, "Casa")).id;
    const outro = (await projects.create(USER, "Outro")).id;
    const first = await taskIn(casa, "Primeira", 1);
    const withoutStatus = await taskIn(casa, "Sem status", 3, undefined);
    const second = await taskIn(casa, "Segunda", 2);
    await taskIn(outro, "De outro projeto", 4);
    const deleted = await taskIn(casa, "Apagada", 5);
    await ctx.db.execute(sql`UPDATE tasks SET deleted_at = ${new Date()} WHERE id = ${deleted}`);

    const all = await cards.ofProject(USER, casa, 10);
    expect(all.items.map((card) => card.task.id)).toEqual([withoutStatus, second, first]);
    expect(all.total).toBe(3);

    const page = await cards.ofProject(USER, casa, 2);
    expect(page.items.map((card) => card.task.id)).toEqual([withoutStatus, second]);
    expect(page.total).toBe(3);

    expect(await cards.ofProject(OTHER_USER, casa, 10)).toEqual({ items: [], total: 0 });
  });

  test("uma serie aparece pela ocorrencia em aberto mais antiga e a destacada aparece por si", async () => {
    const casa = (await projects.create(USER, "Casa")).id;
    const recurrenceId = ulid();
    await ctx.db.execute(sql`INSERT INTO recurrences (id, user_id, project_id, freq, interval_count, time_of_day, starts_on, template)
      VALUES (${recurrenceId}, ${USER}, ${casa}, 'daily', 1, '09:00', '2026-11-01', '{}')`);
    const occurrence = async (day: string, status: string, detached: boolean) => {
      const id = await taskIn(casa, `Dia ${day}`, 1);
      await ctx.db.execute(sql`UPDATE tasks SET recurrence_id = ${recurrenceId}, occurrence_on = ${day},
        status = ${status}, recurrence_detached = ${detached ? 1 : 0} WHERE id = ${id}`);
      return id;
    };
    const done = await occurrence("2026-11-01", "done", true);
    const open = await occurrence("2026-11-02", "todo", false);
    await occurrence("2026-11-03", "todo", false);

    const result = await cards.ofProject(USER, casa, 10);
    expect(result.items.map((card) => card.task.id).sort()).toEqual([done, open].sort());
    expect(result.total).toBe(2);
  });
});
