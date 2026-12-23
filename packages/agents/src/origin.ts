/**
 * De onde veio o que uma execucao faz (spec #534, #539, ADR 0082). As classes dos registros sao as de `@repo/contracts`
 * (`person`, `model`, `tool`); uma execucao e de um agente, entao so tem as duas ultimas.
 */
import { sql, type SqlExecutor } from "@repo/sqlite";

export type RunOrigin = "model" | "tool";
/** A classe da instrucao de uma tarefa agendada: a da pessoa, a que um agente escreveu, ou escrita depois de ler algo de fora. */
export type ScheduleOrigin = "person" | RunOrigin;

/**
 * A classe de uma execucao agora: a dela, ou `tool` se um turno anterior da mesma conversa leu algo de fora (quem le o
 * historico, o resumo ou a sessao o carrega). Calculada a cada leitura: o turno anterior pode ser marcado depois que o
 * seguinte entrou na fila. `undefined`: a execucao nao existe, ou e de outro usuario.
 */
export async function runOriginIn(executor: SqlExecutor, runId: string, userId?: string): Promise<RunOrigin | undefined> {
  const row = await executor.get<{ origin: RunOrigin }>(sql`
    SELECT CASE WHEN r.origin = 'tool' OR EXISTS (
        SELECT 1 FROM agent_runs p
        WHERE p.conversation_id = r.conversation_id AND p.user_id = r.user_id AND p.rowid < r.rowid AND p.origin = 'tool'
      ) THEN 'tool' ELSE 'model' END AS "origin"
    FROM agent_runs r WHERE r.id = ${runId} ${userId === undefined ? sql.empty : sql`AND r.user_id = ${userId}`}`);
  return row?.origin;
}

/** A execucao leu algo de fora. So sobe: nao ha caminho de volta. */
export async function markOutsideReadIn(executor: SqlExecutor, runId: string): Promise<void> {
  await executor.execute(sql`UPDATE agent_runs SET origin = 'tool' WHERE id = ${runId} AND origin <> 'tool'`);
}

/** A classe de uma execucao em andamento, como quem escreve e rele registros a usa. */
export interface RunOriginPort {
  /** A classe agora; a execucao que o `agents.db` nao conhece e `tool`. */
  current(): Promise<RunOrigin>;
  markOutsideRead(): Promise<void>;
}

export function runOriginPort(
  runs: { originOf(runId: string, userId?: string): Promise<RunOrigin | undefined>; markOutsideRead(runId: string): Promise<void> },
  runId: string,
  userId?: string,
): RunOriginPort {
  return {
    current: async () => (await runs.originOf(runId, userId)) ?? "tool",
    markOutsideRead: () => runs.markOutsideRead(runId),
  };
}
