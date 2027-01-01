import type { ProjectComputer, ProjectDetails, ProjectRef, ProjectSummary } from "../..";
import type { ProjectQuery } from "../../ports";
import { projects, type ProjectRow } from "../database/tables";
import { c, rowDecoder, sql } from "@repo/sqlite";
import type { Db } from "../shared/tx";
import { automaticMarkOf } from "./project-mark-rows";
import { ensureGeneralProject, ensurePersonalProject } from "./resolve-project";

export function toProjectRef(row: Pick<ProjectRow, "id" | "name" | "personal" | "glyph" | "glyphChosen" | "hue" | "color">): ProjectRef {
  return {
    id: row.id,
    name: row.name,
    personal: row.personal,
    glyph: row.glyph,
    glyphChosen: row.glyphChosen,
    hue: row.hue,
    ...(row.color ? { color: row.color } : {}),
  };
}

/** Os projetos pelos ids, por id. */
export async function projectsByIds(db: Pick<Db, "all">, ids: readonly string[]): Promise<Map<string, ProjectRef>> {
  if (ids.length === 0) return new Map();
  const rows = await db.all(sql`SELECT ${projects.select()} FROM projects WHERE id IN ${sql.in(ids)}`, projects);
  return new Map(rows.map((row) => [row.id, toProjectRef(row)]));
}

/** O projeto do usuario, ou `undefined` quando nao existe ou e de outro. */
export async function findProject(db: Pick<Db, "all">, userId: string, projectId: string): Promise<ProjectDetails | undefined> {
  const [row] = await db.all(
    sql`SELECT ${projects.select()} FROM projects WHERE id = ${projectId} AND user_id = ${userId}`,
    projects,
  );
  if (!row) return undefined;
  const { description, repository, createdAt, updatedAt } = row;
  return { ...toProjectRef(row), description, repository, automatic: await automaticMarkOf(db, row), createdAt, updatedAt };
}

const projectOfTaskRow = rowDecoder({
  taskId: c.text,
  id: c.text,
  name: c.text,
  personal: c.boolean,
  glyph: c.text,
  glyphChosen: c.boolean,
  hue: c.integer.nullable(),
  color: c.text.nullable(),
});

export class SqliteProjectQuery implements ProjectQuery {
  constructor(private readonly db: Db) {}

  async list(userId: string): Promise<ProjectRef[]> {
    return (await this.rows(userId)).map(toProjectRef);
  }

  async summaries(userId: string): Promise<ProjectSummary[]> {
    const rows = await this.rows(userId);
    const computers = await this.linkedComputers(userId);
    return rows.map((row) => ({
      ...toProjectRef(row),
      description: row.description,
      repository: row.repository,
      computers: computers.filter((entry) => entry.projectId === row.id).map(({ id, name }) => ({ id, name })),
    }));
  }

  async computersOf(userId: string, projectId: string): Promise<ProjectComputer[]> {
    return (await this.linkedComputers(userId)).filter((entry) => entry.projectId === projectId).map(({ id, name }) => ({ id, name }));
  }

  private async rows(userId: string): Promise<ProjectRow[]> {
    await this.db.transaction((tx) => ensurePersonalProject(tx, userId));
    return this.db.all(
      sql`SELECT ${projects.select()} FROM projects WHERE user_id = ${userId}
          ORDER BY personal DESC, lower(name), id`,
      projects,
    );
  }

  /** O id vem do app do computador: o de um projeto que a pessoa nao tem nao casa com nenhum dela. */
  private linkedComputers(userId: string) {
    return this.db.all(
      sql`SELECT linked.value AS "projectId", m.id, m.name FROM machines m, json_each(m.linked_projects) AS linked
          WHERE m.user_id = ${userId} ORDER BY lower(m.name), m.id`,
      rowDecoder({ projectId: c.text, id: c.text, name: c.text }),
    );
  }

  /**
   * O projeto padrao das acoes de IA da pessoa: `Geral`, criado na primeira necessidade (ADR 0045). E o que o
   * `agents.db` recebe como `defaultProject` para que toda thread nasca com projeto.
   */
  defaultProjectId(userId: string): Promise<string> {
    return this.db.transaction((tx) => ensureGeneralProject(tx, userId));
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
            p.glyph AS "glyph", p.glyph_chosen AS "glyphChosen", p.hue AS "hue", p.color AS "color"
          FROM tasks t JOIN projects p ON p.id = t.project_id
          WHERE t.id IN ${sql.in(taskIds)}`,
      projectOfTaskRow,
    );
    return new Map(rows.map((row) => [row.taskId, toProjectRef(row)]));
  }
}
