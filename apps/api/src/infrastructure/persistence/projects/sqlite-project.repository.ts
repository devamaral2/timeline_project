import { ulid } from "ulid";
import { ProjectNameTakenError, ProjectNotFoundError, type ProjectDetails, type ProjectRef, type ProjectUpdate } from "../../../domain";
import type { ProjectRepository } from "../../../domain/ports";
import { projects } from "../database/tables";
import { sql, type SqlFragment } from "@repo/sqlite";
import type { Db } from "../shared/tx";
import { ensurePersonalProject } from "./resolve-project";
import { findProject } from "./sqlite-project.query";

export class SqliteProjectRepository implements ProjectRepository {
  constructor(private readonly db: Db) {}

  async update(userId: string, projectId: string, patch: ProjectUpdate): Promise<ProjectDetails> {
    return this.db.transaction(async (tx) => {
      const assignments: SqlFragment[] = [];
      if (patch.description !== undefined) assignments.push(sql`description = ${patch.description}`);
      if (patch.glyph !== undefined) assignments.push(sql`glyph = ${patch.glyph}`);
      if (patch.color !== undefined) assignments.push(sql`color = ${patch.color}`);
      assignments.push(sql`updated_at = ${new Date()}`);

      await tx.execute(sql`UPDATE projects SET ${sql.join(assignments, sql`, `)}
        WHERE id = ${projectId} AND user_id = ${userId}`);
      const found = await findProject(tx, userId, projectId);
      if (!found) throw new ProjectNotFoundError();
      return found;
    });
  }

  async create(userId: string, name: string): Promise<ProjectRef> {
    return this.db.transaction(async (tx) => {
      // O `diario` nasce antes: o nome dele tambem esta tomado, e criar "Diario" antes de ele existir faria a
      // primeira tarefa sem projeto bater no indice unico.
      await ensurePersonalProject(tx, userId);

      const taken = await tx.get(sql`SELECT id FROM projects WHERE user_id = ${userId} AND lower(name) = lower(${name})`);
      if (taken) throw new ProjectNameTakenError(`Project already exists: ${name}`);

      const id = ulid();
      await tx.execute(projects.insert({ id, userId, name, personal: false }));
      return { id, name, personal: false };
    });
  }
}
