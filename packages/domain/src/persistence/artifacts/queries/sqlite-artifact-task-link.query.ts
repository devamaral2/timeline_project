import { DATA_ORIGINS } from "@repo/contracts/data-origin";
import { TASK_ARTIFACT_RELATIONS, TASK_KINDS } from "../../../sets";
import type { ArtifactTaskLink, ArtifactTaskLinkQuery } from "../../../ports";
import { c, rowDecoder, sql } from "@repo/sqlite";
import type { Db } from "../../shared/tx";

const linkRow = rowDecoder({
  artifactId: c.text,
  taskId: c.text,
  relation: c.oneOf(TASK_ARTIFACT_RELATIONS),
  name: c.text,
  kind: c.oneOf(TASK_KINDS),
  startedAt: c.timestamp.nullable(),
  estimatedFinishAt: c.timestamp.nullable(),
  origin: c.oneOf(DATA_ORIGINS),
});

export class SqliteArtifactTaskLinkQuery implements ArtifactTaskLinkQuery {
  constructor(private readonly db: Db) {}

  async linksOf(artifactIds: readonly string[]): Promise<Map<string, ArtifactTaskLink[]>> {
    const links = new Map<string, ArtifactTaskLink[]>();
    if (artifactIds.length === 0) return links;

    const rows = await this.db.all(
      sql`
        SELECT r.artifact_id AS "artifactId", e.id AS "taskId", r.relation AS "relation", e.name AS "name",
          e.kind AS "kind", e.started_at AS "startedAt", e.estimated_finish_at AS "estimatedFinishAt", e.origin AS "origin"
        FROM task_artifact_relation r
        JOIN tasks e ON e.id = r.task_id
        WHERE r.artifact_id IN ${sql.in(artifactIds)} AND e.deleted_at IS NULL
        ORDER BY r.artifact_id, e.started_at NULLS LAST, e.id`,
      linkRow,
    );

    for (const row of rows) {
      const link: ArtifactTaskLink = {
        taskId: row.taskId,
        relation: row.relation,
        name: row.name,
        kind: row.kind,
        startedAt: row.startedAt ?? undefined,
        estimatedFinishAt: row.estimatedFinishAt ?? undefined,
        origin: row.origin,
      };
      const bucket = links.get(row.artifactId);
      if (bucket) bucket.push(link);
      else links.set(row.artifactId, [link]);
    }
    return links;
  }
}
