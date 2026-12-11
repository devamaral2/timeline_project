import { c, rowDecoder, sql } from "@repo/sqlite";
import { OPEN_REQUEST } from "../requests/agent-status-sql";
import type { Db } from "@repo/domain/persistence";

const idRow = rowDecoder({ id: c.text });

/**
 * O Hermes esta num turno de que nao pode nascer uma tarefa agendada. O que ele grava pelo MCP sai como do dono do MCP,
 * seja quem for que tenha pedido, e ele nao diz em nome de que pedido chama. Sao dois casos:
 *
 * - uma execucao agendada aberta nas maos dele, de qualquer pessoa: a que teve o turno enviado (`mayHaveActed`, que o
 *   worker marca antes do envio e apaga quando ele comprovadamente nao chegou), nao a que ainda espera na fila;
 * - com `mcpOwner` definido, um pedido aberto de outra pessoa na rota do Hermes: ele criaria, na conta do dono, uma
 *   rotina que continuaria agindo depois da conversa.
 */
export async function hermesMayNotSchedule(db: Db, mcpOwner?: string): Promise<boolean> {
  const others = mcpOwner === undefined ? sql.raw("0") : sql`user_id <> ${mcpOwner}`;
  const open = await db.all(
    sql`SELECT id AS "id" FROM tasks
      WHERE deleted_at IS NULL AND status IN ${OPEN_REQUEST} AND data->>'route' = 'hermes'
        AND ((kind = 'cron_run' AND data->>'mayHaveActed') OR ${others})
      LIMIT 1`,
    idRow,
  );
  return open.length > 0;
}
