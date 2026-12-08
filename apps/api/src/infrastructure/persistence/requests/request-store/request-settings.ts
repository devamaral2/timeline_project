import type { ProjectRef, Situation } from "../../../../domain";
import { FINAL_AGENT_STATUSES, reviewFlagsOf, type ReviewChoice } from "../../../../domain/agent-status";
import { sqlList } from "../../database/schema/sets";
import { type Db, jsonMerge, NOW, rowDecoder, sql } from "@repo/sqlite";
import { tasks } from "../../database/tables";

const situationRow = rowDecoder({ situation: tasks.columns.situation });

export async function setProject(database: Db, requestId: string, userId: string, project: ProjectRef): Promise<boolean> {
  // O projeto tem de ser do mesmo usuario: o catalogo vem dele, e a gravacao confere de novo, no mesmo comando.
  const moved = await database.execute(sql`
    UPDATE tasks SET project_id = ${project.id}, revision = revision + 1, updated_at = ${NOW}
    WHERE id = ${requestId} AND user_id = ${userId} AND actor = 'agent' AND kind = 'chat' AND deleted_at IS NULL
      AND EXISTS (SELECT 1 FROM projects WHERE id = ${project.id} AND user_id = ${userId})
    RETURNING id`);
  return moved.rows.length > 0;
}

export async function setReviewChoice(
  database: Db, requestId: string, userId: string, choice: ReviewChoice,
): Promise<{ skipReview: boolean; bookmarked: boolean; situation?: Situation } | undefined> {
  // Uma gravacao so: as duas flags da escolha e, numa conversa que ja terminou o turno, a situacao igual a escolha (o
  // check do banco so deixa situacao em status final; com um turno aberto o fechamento grava).
  const flags = reviewFlagsOf(choice);
  const changed = await database.execute(sql`
    UPDATE tasks SET situation = CASE WHEN status IN (${sqlList(FINAL_AGENT_STATUSES)}) THEN ${choice} ELSE situation END,
      revision = revision + 1, updated_at = ${NOW}, data = ${jsonMerge(sql.raw("data"), flags)}
    WHERE id = ${requestId} AND user_id = ${userId} AND actor = 'agent' AND kind = 'chat' AND deleted_at IS NULL
    RETURNING situation`, situationRow);
  const [row] = changed.rows;
  if (!row) return undefined;
  return { ...flags, ...(row.situation ? { situation: row.situation as Situation } : {}) };
}

/** Troca o nome da conversa so se ele ainda e `from`: o nome que a pessoa deu vale mais que o do modelo. */
export async function retitle(database: Db, requestId: string, from: string, to: string): Promise<boolean> {
  const changed = await database.execute(sql`
    UPDATE tasks SET name = ${to}, updated_at = ${NOW}
    WHERE id = ${requestId} AND actor = 'agent' AND kind = 'chat' AND name = ${from} AND deleted_at IS NULL
    RETURNING id`);
  return changed.rows.length > 0;
}

/** A sessao do Claude Code da conversa (ADR 0037), no `data` dela: so a conversa guarda, e so o ultimo id vale. */
export async function setClaudeSession(database: Db, requestId: string, sessionId: string): Promise<void> {
  await database.execute(sql`
    UPDATE tasks SET data = ${jsonMerge(sql.raw("data"), { claudeSessionId: sessionId })}
    WHERE id = ${requestId} AND actor = 'agent' AND deleted_at IS NULL`);
}
