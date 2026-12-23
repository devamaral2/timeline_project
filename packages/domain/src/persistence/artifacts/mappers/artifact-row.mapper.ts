import { Artifact, artifactModelOf, ArtifactValidationError, type CustomType } from "../../..";
import type { ArtifactRow } from "../../database/tables";

export type { ArtifactRow };

export function mapArtifactRow(row: ArtifactRow, tags: string[] = [], customType?: CustomType): Artifact {
  try {
    return Artifact.rehydrate({
      id: row.id,
      userId: row.userId ?? undefined,
      name: row.name,
      type: row.type,
      schemaVersion: row.schemaVersion,
      data: row.data,
      tags,
      derived: row.derived,
      projectId: row.projectId ?? undefined,
      createdByRunId: row.createdByRunId ?? undefined,
      idempotencyKey: row.idempotencyKey ?? undefined,
      bookmarkedAt: row.bookmarkedAt ?? undefined,
      origin: row.origin,
      model: artifactModelOf(row.model?.provider, row.model?.model),
      customType,
      revision: row.revision,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    throw new ArtifactValidationError(`Invalid artifact ${row.id}: ${message}`);
  }
}
