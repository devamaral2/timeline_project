/**
 * De onde veio o que uma execucao faz (spec #534, #539, ADR 0082). As classes sao as de `@repo/contracts/data-origin`, que este
 * pacote nao pode importar (ADR 0039): `test/arquitetura/origem-do-dado.test.ts` confere que as duas listas sao iguais. Uma
 * execucao e de um agente, entao so tem as duas ultimas.
 */
import { sql, type SqlExecutor } from "@repo/sqlite";

/** A classe da instrucao de uma tarefa agendada: a da pessoa, a que um agente escreveu, ou escrita depois de ler algo de fora. */
export const SCHEDULE_ORIGINS = ["person", "model", "tool"] as const;
export type ScheduleOrigin = (typeof SCHEDULE_ORIGINS)[number];
export type RunOrigin = Exclude<ScheduleOrigin, "person">;

/** A classe do que um agente escreve: nunca `person`, e `tool` se alguma das partes for (ou nao se souber qual e). */
export function agentOrigin(...parts: readonly (ScheduleOrigin | undefined)[]): RunOrigin {
  return parts.some((part) => part === undefined || part === "tool") ? "tool" : "model";
}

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
    current: async () => agentOrigin(await runs.originOf(runId, userId)),
    markOutsideRead: () => runs.markOutsideRead(runId),
  };
}
