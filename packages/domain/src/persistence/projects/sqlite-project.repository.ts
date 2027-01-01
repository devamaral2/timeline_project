import { ulid } from "ulid";
import { ProjectNameTakenError, ProjectNotFoundError, type NewProjectDetails, type ProjectDetails, type ProjectRef, type ProjectUpdate } from "../..";
import type { ProjectRepository } from "../../ports";
import { sql, type SqlFragment } from "@repo/sqlite";
import type { Db } from "../shared/tx";
import { insertProject } from "./insert-project";
import { assertCatalogGlyph, catalogHueOf } from "./project-mark-rows";
import { ensurePersonalProject } from "./resolve-project";
import { findProject } from "./sqlite-project.query";

export class SqliteProjectRepository implements ProjectRepository {
  constructor(private readonly db: Db) {}

  async update(userId: string, projectId: string, patch: ProjectUpdate): Promise<ProjectDetails> {
    return this.db.transaction(async (tx) => {
      const current = await findProject(tx, userId, projectId);
      if (!current) throw new ProjectNotFoundError();

      const assignments: SqlFragment[] = [];
      if (patch.description !== undefined) assignments.push(sql`description = ${patch.description}`);
      if (patch.glyph !== undefined) {
        if (patch.glyph !== null) await assertCatalogGlyph(tx, patch.glyph);
        const glyph = patch.glyph ?? current.automatic.glyph;
        assignments.push(sql`glyph = ${glyph}`, sql`glyph_chosen = ${patch.glyph !== null}`);
      }
      if (patch.color !== undefined) {
        const hue = patch.color === null ? current.automatic.hue : await catalogHueOf(tx, patch.color);
        assignments.push(sql`color = ${patch.color}`, sql`hue = ${hue}`);
      }
      if (patch.repository !== undefined) assignments.push(sql`repository = ${patch.repository}`);
      assignments.push(sql`updated_at = ${new Date()}`);

      await tx.execute(sql`UPDATE projects SET ${sql.join(assignments, sql`, `)}
        WHERE id = ${projectId} AND user_id = ${userId}`);
      const updated = await findProject(tx, userId, projectId);
      if (!updated) throw new ProjectNotFoundError();
      return updated;
    });
  }

  async create(userId: string, name: string, createdByRunId?: string, details: NewProjectDetails = {}): Promise<ProjectRef> {
    return this.db.transaction(async (tx) => {
      // O `diario` nasce antes: o nome dele tambem esta tomado, e criar "Diario" antes de ele existir faria a
      // primeira tarefa sem projeto bater no indice unico.
      await ensurePersonalProject(tx, userId);

      const taken = await tx.get(sql`SELECT id FROM projects WHERE user_id = ${userId} AND lower(name) = lower(${name})`);
      if (taken) throw new ProjectNameTakenError(`Project already exists: ${name}`);

      const id = ulid();
      const mark = await insertProject(tx, { id, userId, name, personal: false, createdByRunId, ...details });
      return { id, name, personal: false, ...mark, glyphChosen: false };
    });
  }
}
