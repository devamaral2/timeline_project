import { Artifact, artifactModelOf, ArtifactValidationError } from "../../../../domain";
import type { ArtifactRow } from "../../database/tables";

export type { ArtifactRow };

export function mapArtifactRow(row: ArtifactRow, tags: string[] = []): Artifact {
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
      model: artifactModelOf(row.model?.provider, row.model?.model),
      revision: row.revision,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    throw new ArtifactValidationError(`Invalid artifact ${row.id}: ${message}`);
  }
}
