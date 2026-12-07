import type {
  PriorTurn,
  RequestRecord,
  RequestTurn,
  StepRecord,
  TurnRef,
} from "../../../../api-core/requests/request-store";
import { isChatKind } from "../../../../domain/agent-status";
import { OFF_REQUEST_LIST_KINDS } from "../../../../domain/sets";
import { sqlList } from "../../database/schema/sets";
import { sql, type SqlExecutor } from "@repo/sqlite";
import { readEntities } from "./request-entities";
import { entriesOf } from "./request-entries";
import { REQUEST_FILTER, REQUEST_SELECT, requestRow, type RequestRow, stepRow, toRequestRecord, toStepRecord } from "./request-records";
import { currentTurnId, turnsOf } from "./request-turns";

type Reader = Pick<SqlExecutor, "all">;

const ACTION = { create: "criou", update: "atualizou", delete: "apagou" } as const;

async function hydrate(database: Reader, rows: readonly RequestRow[]): Promise<RequestRecord[]> {
  const entries = await entriesOf(database, rows.map((row) => row.id));
  return rows.map((row) => toRequestRecord(row, entries.get(row.id) ?? []));
}

export async function findRequest(database: Reader, id: string): Promise<RequestRecord | undefined> {
  const rows = await database.all(sql`${REQUEST_SELECT} WHERE e.id = ${id} AND ${REQUEST_FILTER}`, requestRow);
  return (await hydrate(database, rows))[0];
}

export async function listRequests(database: Reader, userId: string, limit: number): Promise<RequestRecord[]> {
  // A tarefa agendada e as execucoes dela ficam fora so da lista: `findRequest` continua lendo a execucao pelo id.
  const rows = await database.all(
    sql`${REQUEST_SELECT} WHERE e.user_id = ${userId} AND ${REQUEST_FILTER} AND e.kind NOT IN (${sqlList(OFF_REQUEST_LIST_KINDS)})
      ORDER BY e.id DESC LIMIT ${limit}`, requestRow);
  return hydrate(database, rows);
}

export async function sessionTurnsOf(database: Reader, userId: string, sessionId: string, limit: number): Promise<RequestRecord[]> {
  const rows = await database.all(sql`
    ${REQUEST_SELECT} WHERE e.user_id = ${userId} AND (e.id = ${sessionId} OR s.from_task_id = ${sessionId}) AND ${REQUEST_FILTER}
    ORDER BY e.id DESC LIMIT ${limit}`, requestRow);
  return (await hydrate(database, rows)).reverse();
}

export async function readSteps(database: Reader, { id: requestId, turnId }: TurnRef): Promise<StepRecord[]> {
  // Numa conversa os passos sao do turno; um pedido comum nao tem turno e le todos.
  const turn = turnId ?? await currentTurnId(database, requestId);
  const rows = await database.all(sql`
    SELECT s.id AS id, s.status AS status, s.name AS name, s.data AS data, s.started_at AS "startedAt", s.finished_at AS "finishedAt"
    FROM task_task_relation r JOIN tasks s ON s.id = r.to_task_id
    WHERE r.from_task_id = ${requestId} AND r.relation = 'step' AND s.kind = 'step'
      ${turn ? sql`AND s.data->>'turnId' = ${turn}` : sql``}
    ORDER BY s.id`, stepRow);
  const entries = await entriesOf(database, rows.map((row) => row.id));
  return rows.map((row) => toStepRecord(requestId, row, entries.get(row.id) ?? []));
}

export async function turnsOfRequest(database: Reader, requestId: string): Promise<RequestTurn[]> {
  const [row] = await database.all(sql`${REQUEST_SELECT} WHERE e.id = ${requestId} AND e.kind = 'chat' AND ${REQUEST_FILTER}`, requestRow);
  if (!row) return [];
  const entries = (await entriesOf(database, [row.id])).get(row.id) ?? [];
  return Promise.all(turnsOf(entries).map(async (turn) => ({
    record: toRequestRecord(row, entries, turn.id),
    steps: await readSteps(database, { id: requestId, turnId: turn.id }),
    entities: await readEntities(database, { id: requestId, turnId: turn.id }),
  })));
}

export async function priorTurnsOf(
  database: Reader, request: TurnRef & Pick<RequestRecord, "userId" | "kind">, limit: number,
): Promise<PriorTurn[]> {
  if (!isChatKind(request.kind) || !request.turnId) return [];
  const [row] = await database.all(sql`
    ${REQUEST_SELECT} WHERE e.id = ${request.id} AND e.user_id = ${request.userId} AND e.kind = 'chat' AND ${REQUEST_FILTER}`, requestRow);
  if (!row) return [];
  const turns = turnsOf((await entriesOf(database, [row.id])).get(row.id) ?? []);
  const before = turns.slice(0, Math.max(0, turns.findIndex((turn) => turn.id === request.turnId))).slice(-limit);
  const priorTurns: PriorTurn[] = [];
  for (const turn of before) {
    if (!turn.closed || !turn.message.content) continue;
    const said = turn.entries.filter((entry) => entry.kind === "message" && entry.role === "agent").at(-1)?.content;
    // Quem age pela rota por passos nao escreve resposta: o que ele fez e o que o turno tocou.
    const done = said ? undefined : await readEntities(database, { id: request.id, turnId: turn.id });
    const answer = said ?? (done && done.length > 0 && turn.closed.data.status === "completed"
      ? `Registros: ${done.map((entity) => `${ACTION[entity.operation]} "${entity.summary.name}"`).join(", ")}`
      : undefined);
    if (answer) priorTurns.push({ prompt: turn.message.content, answer });
  }
  return priorTurns;
}
