import { type Artifact, ArtifactNotFoundError, ArtifactRevisionConflictError, CustomType } from "../../..";
import type { CustomTypeRepository } from "../../../ports";
import { sql } from "@repo/sqlite";
import { artifacts, artifactTypes } from "../../database/tables";
import type { Db } from "../../shared/tx";
import { customTypeOf } from "../mappers/custom-type-row.mapper";
import { findArtifactByIdempotencyKey, hydrateArtifacts, insertArtifact } from "./sqlite-artifact.repository";

export class SqliteCustomTypeRepository implements CustomTypeRepository {
  constructor(private readonly db: Db) {}

  async create(type: CustomType, first: Artifact): Promise<{ type: CustomType; record: Artifact; replayed: boolean }> {
    return this.db.transaction(async (tx) => {
      if (first.idempotencyKey !== undefined) {
        const record = await findArtifactByIdempotencyKey(tx, type.userId, first.idempotencyKey);
        if (record?.customType) return { type: record.customType, record, replayed: true };
      }
      await tx.execute(
        artifactTypes.insert({
          id: type.id,
          revision: type.revision,
          userId: type.userId,
          name: type.name,
          icon: type.icon,
          hue: type.hue,
          fields: type.fields,
          layout: type.layout,
          createdAt: type.createdAt,
          updatedAt: type.updatedAt,
          createdByRunId: type.createdByRunId ?? null,
          idempotencyKey: type.idempotencyKey ?? null,
          origin: type.origin,
        }),
      );
      await insertArtifact(tx, first);
      return { type, record: first, replayed: false };
    });
  }

  async update(type: CustomType, expectedRevision: number): Promise<void> {
    const result = await this.db.execute(sql`
      UPDATE artifact_types
      SET name = ${type.name}, icon = ${type.icon}, hue = ${type.hue}, fields = ${sql.json(type.fields)}, layout = ${sql.json(type.layout)},
          revision = ${type.revision}, origin = ${type.origin}, updated_at = ${type.updatedAt}
      WHERE id = ${type.id} AND user_id = ${type.userId} AND revision = ${expectedRevision}
      RETURNING id`);
    if (result.rows.length > 0) return;
    if (!(await this.find(type.userId, type.id))) throw new ArtifactNotFoundError(`Artifact type not found: ${type.id}`);
    throw new ArtifactRevisionConflictError(`Artifact type ${type.id} changed since it was read`);
  }

  async listByUserId(userId: string): Promise<CustomType[]> {
    const rows = await this.db.all(
      sql`SELECT ${artifactTypes.select()} FROM artifact_types WHERE user_id = ${userId} ORDER BY updated_at DESC, id DESC`,
      artifactTypes,
    );
    return rows.map(customTypeOf);
  }

  async find(userId: string, id: string): Promise<CustomType | null> {
    const row = await this.db.get(sql`SELECT ${artifactTypes.select()} FROM artifact_types WHERE id = ${id} AND user_id = ${userId}`, artifactTypes);
    return row ? customTypeOf(row) : null;
  }

  async recordsOf(typeId: string, limit?: number): Promise<Artifact[]> {
    const rows = await this.db.all(
      sql`SELECT ${artifacts.select()} FROM artifacts
          WHERE type = 'custom' AND deleted_at IS NULL AND data ->> 'typeId' = ${typeId}
          ORDER BY created_at DESC, id DESC ${limit === undefined ? sql.empty : sql`LIMIT ${limit}`}`,
      artifacts,
    );
    return hydrateArtifacts(this.db, rows);
  }
}
