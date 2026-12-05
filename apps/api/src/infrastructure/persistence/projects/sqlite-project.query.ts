import type { ProjectDetails, ProjectRef } from "../../../domain";
import type { ProjectQuery } from "../../../domain/ports";
import { PROJECT_COLORS, PROJECT_GLYPHS } from "../../../domain/sets";
import { projects, type ProjectRow } from "../database/tables";
import { c, rowDecoder, sql } from "@repo/sqlite";
import type { Db } from "../shared/tx";
import { ensurePersonalProject } from "./resolve-project";

export function toProjectRef(row: Pick<ProjectRow, "id" | "name" | "personal" | "glyph" | "color">): ProjectRef {
  return {
    id: row.id,
    name: row.name,
    personal: row.personal,
    ...(row.glyph ? { glyph: row.glyph } : {}),
    ...(row.color ? { color: row.color } : {}),
  };
}

/** Os projetos pelos ids, por id. */
export async function projectsByIds(db: Pick<Db, "all">, ids: readonly string[]): Promise<Map<string, ProjectRef>> {
  if (ids.length === 0) return new Map();
  const rows = await db.all(sql`SELECT ${projects.select()} FROM projects WHERE id IN ${sql.in(ids)}`, projects);
  return new Map(rows.map((row) => [row.id, toProjectRef(row)]));
}

export function toProjectDetails(row: ProjectRow): ProjectDetails {
  const { description, createdAt, updatedAt } = row;
  return { ...toProjectRef(row), description, createdAt, updatedAt };
}

/** O projeto do usuario, ou `undefined` quando nao existe ou e de outro. */
export async function findProject(db: Pick<Db, "all">, userId: string, projectId: string): Promise<ProjectDetails | undefined> {
  const rows = await db.all(
    sql`SELECT ${projects.select()} FROM projects WHERE id = ${projectId} AND user_id = ${userId}`,
    projects,
  );
  return rows[0] ? toProjectDetails(rows[0]) : undefined;
}

const projectOfTaskRow = rowDecoder({
  taskId: c.text,
  id: c.text,
  name: c.text,
  personal: c.boolean,
  glyph: c.oneOf(PROJECT_GLYPHS).nullable(),
  color: c.oneOf(PROJECT_COLORS).nullable(),
});

export class SqliteProjectQuery implements ProjectQuery {
  constructor(private readonly db: Db) {}

  async list(userId: string): Promise<ProjectRef[]> {
    await this.db.transaction((tx) => ensurePersonalProject(tx, userId));
    const rows = await this.db.all(
      sql`SELECT ${projects.select()} FROM projects WHERE user_id = ${userId}
          ORDER BY personal DESC, lower(name), id`,
      projects,
    );
    return rows.map(toProjectRef);
  }

  find(userId: string, projectId: string): Promise<ProjectDetails | undefined> {
    return findProject(this.db, userId, projectId);
  }

  byIds(ids: readonly string[]): Promise<Map<string, ProjectRef>> {
    return projectsByIds(this.db, ids);
  }

  async ofTasks(taskIds: readonly string[]): Promise<Map<string, ProjectRef>> {
    if (taskIds.length === 0) return new Map();
    const rows = await this.db.all(
      sql`SELECT t.id AS "taskId", p.id AS "id", p.name AS "name", p.personal AS "personal",
            p.glyph AS "glyph", p.color AS "color"
          FROM tasks t JOIN projects p ON p.id = t.project_id
          WHERE t.id IN ${sql.in(taskIds)}`,
      projectOfTaskRow,
    );
    return new Map(rows.map((row) => [row.taskId, toProjectRef(row)]));
  }
}
