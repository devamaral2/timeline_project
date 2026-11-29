import type {
  EntitySummary,
  LinkRecord,
  RequestEntityRecord,
  TurnRef,
} from "../../../../api-core/requests/request-store";
import { c, rowDecoder, sql, type SqlExecutor } from "@repo/sqlite";
import { currentTurnId } from "./request-turns";

/** Uma entidade tocada, vinda das duas consultas de `entities` (a tarefa e o artefato tem as mesmas colunas). */
const touchedRow = rowDecoder({
  sourceId: c.text,
  step: c.boolean,
  kind: c.oneOf(["task", "artifact"] as const),
  id: c.text,
  relation: c.text,
  name: c.text,
  taskKind: c.text.nullable(),
  startedAt: c.timestamp.nullable(),
  estimatedFinishAt: c.timestamp.nullable(),
  series: c.boolean,
  artifactType: c.text.nullable(),
  preview: c.text.nullable(),
});

const finalizedRow = rowDecoder({
  data: c.json<{ entity: { kind: string; id: string }; links?: LinkRecord[] }>(),
});

const TEXT_PREVIEW_CHARS = 200;

const OPERATION: Record<string, RequestEntityRecord["operation"]> = {
  generates: "create", creates: "create", updates: "update", deletes: "delete",
};

const iso = (value: Date | null): string | undefined => value?.toISOString();

/** As entidades que o pedido (ou o turno dele) tocou, com a marca de finalizada e as ligacoes. */
export async function readEntities(database: Pick<SqlExecutor, "all">, { id: requestId, turnId }: TurnRef): Promise<RequestEntityRecord[]> {
  // As relacoes partem dos passos; na voz e no alimento, do proprio pedido. A tarefa que um passo tocou tambem
  // ganha a relacao do pedido: com o mesmo instante, o passo vem antes e vale (`step DESC`). Numa conversa so contam
  // os passos do turno: as relacoes do proprio pedido misturariam os turnos.
  const turn = turnId ?? await currentTurnId(database, requestId);
  const sources = turn
    ? sql`WITH sources AS (
      SELECT r.to_task_id AS id, 1 AS step FROM task_task_relation r JOIN tasks s ON s.id = r.to_task_id
      WHERE r.from_task_id = ${requestId} AND r.relation = 'step' AND s.data->>'turnId' = ${turn})`
    : sql`WITH sources AS (
      SELECT ${requestId} AS id, 0 AS step
      UNION ALL
      SELECT to_task_id, 1 FROM task_task_relation WHERE from_task_id = ${requestId} AND relation = 'step')`;
  const [touched, finalized] = await Promise.all([
    database.all(sql`
      ${sources}
      SELECT sources.id AS "sourceId", sources.step AS step, 'task' AS kind, e.id AS id, r.relation AS relation,
        e.name AS name, e.kind AS "taskKind", e.started_at AS "startedAt", e.estimated_finish_at AS "estimatedFinishAt",
        (e.recurrence_id IS NOT NULL AND NOT e.recurrence_detached) AS series,
        NULL AS "artifactType", NULL AS preview, r.created_at AS "createdAt"
      FROM sources
      JOIN task_task_relation r ON r.from_task_id = sources.id AND r.relation IN ('generates', 'updates', 'deletes')
      JOIN tasks e ON e.id = r.to_task_id
      UNION ALL
      SELECT sources.id, sources.step, 'artifact', a.id, r.relation, a.name, NULL, NULL, NULL, 0, a.type,
        substr(COALESCE(a.data->>'body', a.data->>'description', ''), 1, ${TEXT_PREVIEW_CHARS}), r.created_at
      FROM sources
      JOIN task_artifact_relation r ON r.task_id = sources.id
      JOIN artifacts a ON a.id = r.artifact_id
      ORDER BY "createdAt", step DESC, "sourceId", id`, touchedRow),
    database.all(sql`
      ${sources}
      SELECT n.data AS data FROM sources JOIN task_entries n ON n.task_id = sources.id
      WHERE n.kind = 'result' AND n.data->>'type' = 'finalized' ORDER BY n.id`, finalizedRow),
  ]);

  const key = (kind: string, id: string) => `${kind}:${id}`;
  const records = new Map<string, RequestEntityRecord>();
  for (const row of touched) {
    const { kind, id } = row;
    // A mesma entidade tocada por dois passos conta uma vez: vale o primeiro.
    if (records.has(key(kind, id))) continue;
    const summary: EntitySummary = kind === "task"
      ? {
        name: row.name, taskKind: String(row.taskKind),
        ...(row.startedAt ? { startedAt: iso(row.startedAt) } : {}),
        ...(row.estimatedFinishAt ? { estimatedFinishAt: iso(row.estimatedFinishAt) } : {}),
        ...(row.series ? { series: true } : {}),
      }
      : { name: row.name, artifactType: String(row.artifactType), ...(row.preview ? { text: row.preview } : {}) };
    records.set(key(kind, id), {
      requestId, kind, id, stepId: row.sourceId, operation: OPERATION[row.relation] ?? "update",
      // O que o proprio pedido tocou (voz, alimento) nao passa pela finalizacao.
      summary, finalized: !row.step, links: [],
    });
  }
  for (const { data } of finalized) {
    const record = records.get(key(data.entity.kind, data.entity.id));
    if (record) record.finalized = true;
    // A ligacao vale para os dois lados: as duas pontas a enxergam.
    for (const link of data.links ?? []) {
      for (const end of [link.from, link.to]) records.get(key(end.kind, end.id))?.links.push(link);
    }
  }
  return [...records.values()];
}
