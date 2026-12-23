import {
  Artifact,
  type ArtifactModel,
  ArtifactNotFoundError,
  ArtifactOwnershipError,
  ArtifactRevisionConflictError,
  type ArtifactWrites,
  type CustomType,
  type FoodData,
} from "../../..";
import type {
  ArtifactRepository,
  FoodGenerationPayload,
  FoodGenerationRepository,
  PendingFoodQuery,
} from "../../../ports";
import { artifactArtifactRelation, artifacts, artifactTags, artifactTypes } from "../../database/tables";
import { type DataOrigin, leastTrustedOrigin } from "@repo/contracts/data-origin";
import { NOW, sql, type SqlFragment } from "@repo/sqlite";
import { resolveProjectId } from "../../projects/resolve-project";
import { classifyUpdateFailure } from "../../shared/classify-update-failure";
import type { Db, Tx } from "../../shared/tx";
import { upsertTagIds } from "../../shared/upsert-tag-ids";
import { updatedOrigin } from "../../shared/origin";
import { mapArtifactRow, type ArtifactRow } from "../mappers/artifact-row.mapper";
import { customTypeOf } from "../mappers/custom-type-row.mapper";
import { scheduleFoodGeneration, selectPendingFoods } from "./food-generation";

/** `author`: a classe de quem grava (ADR 0082); a linha fica com a menos confiavel entre ela e a do artefato. */
export async function insertArtifact(tx: Tx, artifact: Artifact, author: DataOrigin = artifact.origin): Promise<void> {
  // O artefato global nao e de ninguem e nao tem projeto.
  const projectId = artifact.userId
    ? await resolveProjectId(tx, { userId: artifact.userId, projectId: artifact.projectId })
    : null;
  await tx.execute(
    artifacts.insert({
      id: artifact.id,
      revision: artifact.revision,
      userId: artifact.userId ?? null,
      name: artifact.name,
      type: artifact.type as ArtifactRow["type"],
      schemaVersion: artifact.schemaVersion,
      data: artifact.data,
      derived: artifact.derived,
      model: artifact.model ?? null,
      projectId,
      createdAt: artifact.createdAt,
      updatedAt: artifact.updatedAt,
      createdByRunId: artifact.createdByRunId ?? null,
      idempotencyKey: artifact.idempotencyKey ?? null,
      origin: leastTrustedOrigin(artifact.origin, author),
    }),
  );
  await insertArtifactTags(tx, artifact);
  scheduleFoodGeneration(tx, artifact);
}

async function insertArtifactTags(tx: Tx, artifact: Artifact): Promise<void> {
  if (artifact.tags.length === 0 || !artifact.userId) return;

  const tagIds = await upsertTagIds(tx, artifact.userId, artifact.tags);
  await tx.execute(artifactTags.insert(tagIds.map((tagId) => ({ artifactId: artifact.id, tagId }))));
}

/**
 * O artefato que o usuario ja criou com esta chave, se houver; vale mesmo apagado (ver `findTaskByIdempotencyKey`).
 * Quem le a etiqueta de volta e o repositorio; aqui so a linha, que e o que o lote precisa.
 */
export async function findArtifactByIdempotencyKey(
  db: Pick<Db | Tx, "all" | "get">,
  userId: string,
  key: string,
): Promise<Artifact | undefined> {
  const row = await db.get(
    sql`SELECT ${artifacts.select()} FROM artifacts WHERE user_id = ${userId} AND idempotency_key = ${key}`,
    artifacts,
  );
  return row ? (await hydrateArtifacts(db, [row]))[0] : undefined;
}

/** Os artefatos de linhas ja lidas, com as etiquetas e, no `custom`, com o tipo da pessoa. */
export async function hydrateArtifacts(db: Pick<Db | Tx, "all">, rows: readonly ArtifactRow[]): Promise<Artifact[]> {
  if (rows.length === 0) return [];

  const tagRows = await db.all<{ artifactId: string; name: string }>(sql`
    SELECT atg.artifact_id AS "artifactId", t.name AS "name"
    FROM artifact_tags atg JOIN tags t ON t.id = atg.tag_id
    WHERE atg.artifact_id IN ${sql.in(rows.map((row) => row.id))}`);
  const tagsByArtifact = new Map<string, string[]>();
  for (const { artifactId, name } of tagRows) {
    tagsByArtifact.set(artifactId, [...(tagsByArtifact.get(artifactId) ?? []), name]);
  }
  const types = await customTypesOf(db, rows);
  return rows.map((row) => mapArtifactRow(row, tagsByArtifact.get(row.id) ?? [], types.get(typeIdOf(row))));
}

const typeIdOf = (row: ArtifactRow): string => (row.type === "custom" ? (row.data as { typeId: string }).typeId : "");

async function customTypesOf(db: Pick<Db | Tx, "all">, rows: readonly ArtifactRow[]): Promise<Map<string, CustomType>> {
  const ids = [...new Set(rows.map(typeIdOf).filter(Boolean))];
  if (ids.length === 0) return new Map();
  const found = await db.all(sql`SELECT ${artifactTypes.select()} FROM artifact_types WHERE id IN ${sql.in(ids)}`, artifactTypes);
  return new Map(found.map((row) => [row.id, customTypeOf(row)]));
}

/** Artefato apagado conta como inexistente; artefato global nao e de ninguem, entao ninguem o edita. */
export async function updateArtifactAggregate(
  tx: Tx,
  artifact: Artifact,
  actorUserId: string,
  expectedRevision: number,
  author: DataOrigin = artifact.origin,
): Promise<void> {
  // O artefato lido sempre traz o projeto; `null` e a edicao que o devolve a `diario`. Quem nao tem projeto no
  // agregado deixa a coluna como esta.
  const projectId =
    artifact.projectId === undefined
      ? undefined
      : await resolveProjectId(tx, { userId: actorUserId, projectId: artifact.projectId });
  const result = await tx.execute(sql`
    UPDATE artifacts
    SET ${projectId === undefined ? sql.empty : sql`project_id = ${projectId},`}
        name = ${artifact.name},
        type = ${artifact.type},
        schema_version = ${artifact.schemaVersion},
        data = ${sql.json(artifact.data)},
        model = ${artifact.model ? sql.json(artifact.model) : null},
        revision = ${artifact.revision},
        origin = ${updatedOrigin(author, artifact)},
        updated_at = ${NOW}
    WHERE id = ${artifact.id}
      AND user_id = ${actorUserId}
      AND revision = ${expectedRevision}
      AND deleted_at IS NULL
    RETURNING revision
  `);

  if (result.rows.length > 0) {
    await tx.execute(sql`DELETE FROM artifact_tags WHERE artifact_id = ${artifact.id}`);
    await insertArtifactTags(tx, artifact);
    return;
  }

  const existing = await tx.get<{ userId: string | null; revision: number }>(sql`
    SELECT user_id AS "userId", revision FROM artifacts WHERE id = ${artifact.id} AND deleted_at IS NULL`);

  classifyUpdateFailure(existing ? { userId: existing.userId ?? "", revision: existing.revision } : undefined, actorUserId, expectedRevision, {
    notFound: () => new ArtifactNotFoundError(`Artifact not found: ${artifact.id}`),
    ownership: () => new ArtifactOwnershipError(),
    conflict: (message) => new ArtifactRevisionConflictError(message),
  });
}

/**
 * Grava os artefatos que viajam com uma tarefa ou uma serie. Vem antes das
 * relacoes, na mesma transacao: uma relacao aponta para um artefato que ja existe.
 */
export async function writeArtifacts(
  tx: Tx,
  writes: ArtifactWrites | undefined,
  author: DataOrigin,
): Promise<void> {
  for (const artifact of writes?.created ?? []) {
    await insertArtifact(tx, artifact, author);
  }
  for (const { artifact, expectedRevision } of writes?.updated ?? []) {
    await updateArtifactAggregate(tx, artifact, artifact.userId ?? "", expectedRevision, author);
  }
  await insertDerivations(tx, writes?.derivations ?? []);
}

/**
 * O artefato que nasce numa tarefa, sem projeto escolhido, fica no projeto dela (ADR 0028). Roda depois que as
 * relacoes do lote existem, porque so entao se sabe em que tarefa ele nasceu e que projeto a tarefa recebeu. Com mais
 * de uma, vale a primeira em que ele foi ligado. Sem tarefa, ele fica onde a resolucao o pos.
 */
export async function inheritTaskProject(tx: Tx, created: readonly Artifact[]): Promise<void> {
  for (const artifact of created) {
    if (!artifact.userId || artifact.projectId !== undefined) continue;
    await tx.execute(sql`
      UPDATE artifacts
      SET project_id = coalesce((
        SELECT t.project_id FROM task_artifact_relation r JOIN tasks t ON t.id = r.task_id
        WHERE r.artifact_id = ${artifact.id} AND t.user_id = ${artifact.userId} AND t.deleted_at IS NULL
        -- A ordem em que o lote gravou as relacoes, que e a de taskIds.
        ORDER BY r.rowid
        LIMIT 1
      ), project_id)
      WHERE id = ${artifact.id}`);
  }
}

/** O artefato novo do modelo de uma serie, sem projeto escolhido, fica no projeto dela. */
export async function inheritRecurrenceProject(
  tx: Tx,
  recurrenceId: string,
  created: readonly Artifact[],
): Promise<void> {
  for (const artifact of created) {
    if (!artifact.userId || artifact.projectId !== undefined) continue;
    await tx.execute(sql`
      UPDATE artifacts
      SET project_id = coalesce((SELECT project_id FROM recurrences WHERE id = ${recurrenceId}), project_id)
      WHERE id = ${artifact.id}`);
  }
}

/** De qual original saiu cada copia. Nao conta como edicao de nenhum dos dois. */
export async function insertDerivations(
  tx: Tx,
  derivations: readonly { originalId: string; copyId: string }[],
): Promise<void> {
  if (derivations.length === 0) return;
  await tx.execute(
    artifactArtifactRelation.insert(
      derivations.map(({ originalId, copyId }) => ({
        fromArtifactId: originalId,
        toArtifactId: copyId,
        relation: "derives" as const,
      })),
    ),
  );
}

/**
 * Soft delete: as relacoes ficam e a leitura filtra `deleted_at IS NULL`.
 * Apagar uma tarefa nao apaga os artefatos dela; so solta a relacao.
 */
export async function softDeleteArtifact(tx: Tx, artifactId: string, actorUserId: string): Promise<void> {
  const existing = await tx.get<{ userId: string | null }>(sql`
    SELECT user_id AS "userId" FROM artifacts WHERE id = ${artifactId} AND deleted_at IS NULL`);

  if (!existing) throw new ArtifactNotFoundError(`Artifact not found: ${artifactId}`);
  if (existing.userId !== actorUserId) throw new ArtifactOwnershipError();

  await tx.execute(sql`UPDATE artifacts SET deleted_at = ${NOW}, updated_at = ${NOW} WHERE id = ${artifactId}`);
}

export class SqliteArtifactRepository implements ArtifactRepository, FoodGenerationRepository, PendingFoodQuery {
  constructor(private readonly db: Db) {}

  listPendingFoods(options: { updatedBefore: Date; afterId?: string; limit: number }) {
    const after = options.afterId === undefined ? sql.empty : sql`AND id > ${options.afterId}`;
    return selectPendingFoods(this.db, sql`AND updated_at <= ${options.updatedBefore} ${after}`, options.limit);
  }

  async finishFoodGeneration(
    payload: FoodGenerationPayload,
    data: FoodData | null,
    model?: ArtifactModel,
    origin: DataOrigin = "model",
  ): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      let applied = false;
      if (data) {
        const updated = await tx.execute(sql`
          UPDATE artifacts
          SET data = ${sql.json(data)},
              model = COALESCE(${model ? sql.json(model) : null}, model),
              revision = revision + 1,
              -- Os nutrientes sao escritos pela IA: o registro deixa de ser so da pessoa.
              origin = ${updatedOrigin(origin === "person" ? "model" : origin, { origin: "person", contentRewritten: false })},
              updated_at = ${NOW}
          WHERE id = ${payload.artifactId}
            AND user_id = ${payload.userId}
            AND revision = ${payload.expectedRevision}
            AND type = 'food'
            AND deleted_at IS NULL
            AND data->'generation'->>'status' = 'pending'
            AND data->>'description' = ${payload.description}
            AND name = ${payload.name}
          RETURNING id
        `);
        applied = updated.rows.length > 0;
      }
      return applied;
    });
  }

  async save(artifact: Artifact): Promise<Artifact> {
    return this.db.transaction(async (tx) => {
      if (artifact.userId !== undefined && artifact.idempotencyKey !== undefined) {
        const created = await findArtifactByIdempotencyKey(tx, artifact.userId, artifact.idempotencyKey);
        if (created) {
          // A repeticao de uma gravacao que caiu antes de abrir a execucao a repara (a porta e idempotente).
          scheduleFoodGeneration(tx, created);
          return created;
        }
      }
      await insertArtifact(tx, artifact);
      return artifact;
    });
  }

  async update(artifact: Artifact, actorUserId: string, expectedRevision: number): Promise<void> {
    await this.db.transaction(async (tx) => {
      await updateArtifactAggregate(tx, artifact, actorUserId, expectedRevision);
    });
  }

  async setBookmark(artifactId: string, actorUserId: string, at: Date | null): Promise<Artifact> {
    return this.db.transaction(async (tx) => {
      const existing = await tx.get<{ userId: string | null }>(sql`
        SELECT user_id AS "userId" FROM artifacts WHERE id = ${artifactId} AND deleted_at IS NULL`);
      if (!existing) throw new ArtifactNotFoundError(`Artifact not found: ${artifactId}`);
      if (existing.userId !== actorUserId) throw new ArtifactOwnershipError();
      // Salvar de novo o que ja esta salvo mantem o instante: a ordem de Salvos nao muda por um segundo toque.
      await tx.execute(
        at === null
          ? sql`UPDATE artifacts SET bookmarked_at = NULL WHERE id = ${artifactId}`
          : sql`UPDATE artifacts SET bookmarked_at = coalesce(bookmarked_at, ${at}) WHERE id = ${artifactId}`,
      );
      const rows = await tx.all(sql`SELECT ${artifacts.select()} FROM artifacts WHERE id = ${artifactId} AND deleted_at IS NULL`, artifacts);
      const saved = (await hydrateArtifacts(tx, rows))[0];
      if (!saved) throw new ArtifactNotFoundError(`Artifact not found: ${artifactId}`);
      return saved;
    });
  }

  async delete(artifactId: string, actorUserId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      await softDeleteArtifact(tx, artifactId, actorUserId);
    });
  }

  async findById(artifactId: string): Promise<Artifact | null> {
    const [artifact] = await this.findByIds([artifactId]);
    return artifact ?? null;
  }

  async findByIds(artifactIds: readonly string[]): Promise<Artifact[]> {
    if (artifactIds.length === 0) return [];

    const rows = await this.db.all(
      sql`SELECT ${artifacts.select()} FROM artifacts WHERE id IN ${sql.in(artifactIds)} AND deleted_at IS NULL`,
      artifacts,
    );
    return this.hydrate(rows);
  }

  async listByUserId(userId: string, filter?: { types?: readonly string[] }): Promise<Artifact[]> {
    const types: SqlFragment = filter?.types?.length ? sql`AND type IN ${sql.in(filter.types)}` : sql.empty;
    const rows = await this.db.all(
      sql`SELECT ${artifacts.select()} FROM artifacts
          WHERE user_id = ${userId} AND deleted_at IS NULL AND NOT derived ${types}
          ORDER BY updated_at DESC, id DESC`,
      artifacts,
    );
    return this.hydrate(rows);
  }

  async listGlobal(type: string): Promise<Artifact[]> {
    const rows = await this.db.all(
      sql`SELECT ${artifacts.select()} FROM artifacts
          WHERE user_id IS NULL AND deleted_at IS NULL AND type = ${type}
          ORDER BY name`,
      artifacts,
    );
    return this.hydrate(rows);
  }

  private hydrate(rows: readonly ArtifactRow[]): Promise<Artifact[]> {
    return hydrateArtifacts(this.db, rows);
  }
}
