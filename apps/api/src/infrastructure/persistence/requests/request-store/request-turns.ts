import { c, rowDecoder, sql, type SqlExecutor } from "@repo/sqlite";
import type { EntryRow } from "./request-entries";

/** Um turno da conversa, lido das entradas: `closed` quando ele ja tem a entrada de fim (`result` com `type: "turn"`). */
const turnMarkRow = rowDecoder({ id: c.text, closed: c.boolean, route: c.text.nullable(), job: c.text.nullable() });

/** Os turnos da conversa, do mais antigo para o mais novo: `closed` e se ja tem a entrada de fim. Vazio fora de uma conversa. */
export async function turnMarks(executor: Pick<SqlExecutor, "all">, requestId: string) {
  return executor.all(sql`
    SELECT m.data->>'turnId' AS id, m.data->>'route' AS route, m.data->>'job' AS job,
      EXISTS (
        SELECT 1 FROM task_entries r
        WHERE r.task_id = m.task_id AND r.kind = 'result' AND r.data->>'type' = 'turn' AND r.data->>'turnId' = m.data->>'turnId'
      ) AS closed
    FROM task_entries m
    WHERE m.task_id = ${requestId} AND m.kind = 'message' AND m.role = 'user' AND m.data->>'turnId' IS NOT NULL
    ORDER BY m.id`, turnMarkRow);
}

/** O turno em andamento: o mais antigo aberto ou, sem nenhum, o ultimo. Nada fora de uma conversa. */
export async function currentTurnId(executor: Pick<SqlExecutor, "all">, requestId: string): Promise<string | undefined> {
  const marks = await turnMarks(executor, requestId);
  return (marks.find((mark) => !mark.closed) ?? marks.at(-1))?.id;
}

/** O turno anterior a `turnId` terminou esperando resposta (`dispatch.awaitsReply` na marca do fim). */
export async function previousTurnAwaitsReply(
  executor: Pick<SqlExecutor, "all">, requestId: string, turnId: string | undefined,
): Promise<boolean> {
  const marks = await turnMarks(executor, requestId);
  const previous = marks[marks.findIndex((mark) => mark.id === turnId) - 1];
  if (!previous) return false;
  const awaiting = await executor.all(sql`
    SELECT id FROM task_entries
    WHERE task_id = ${requestId} AND kind = 'result' AND data->>'type' = 'turn' AND data->>'turnId' = ${previous.id}
      AND data->>'$.dispatch.awaitsReply'
    LIMIT 1`);
  return awaiting.length > 0;
}

/**
 * Quem escreve no pedido em nome de um turno (`turnId`) so o faz enquanto ele e o turno em andamento da conversa: o
 * worker de um turno cancelado, que acorda depois, nao mexe no turno seguinte. Sem `turnId`, sempre.
 */
export async function isTurnOf(executor: Pick<SqlExecutor, "all">, requestId: string, turnId: string | undefined): Promise<boolean> {
  if (!turnId) return true;
  return (await turnMarks(executor, requestId)).find((mark) => !mark.closed)?.id === turnId;
}

/** Um turno da conversa lido das entradas: a mensagem que o abriu, tudo o que o turno gravou depois e a marca do fim. */
export interface TurnEntries {
  id: string;
  message: EntryRow;
  entries: EntryRow[];
  closed?: EntryRow;
}

/** Agrupa as entradas de uma conversa por `turnId`, na ordem em que os turnos foram abertos. */
export function turnsOf(entries: readonly EntryRow[]): TurnEntries[] {
  const turns = new Map<string, TurnEntries>();
  for (const entry of entries) {
    const id = entry.data.turnId;
    if (typeof id !== "string") continue;
    const turn = turns.get(id);
    if (!turn) {
      if (entry.kind === "message" && entry.role === "user") turns.set(id, { id, message: entry, entries: [entry] });
      continue;
    }
    turn.entries.push(entry);
    if (entry.kind === "result" && entry.data.type === "turn") turn.closed = entry;
  }
  return [...turns.values()];
}
