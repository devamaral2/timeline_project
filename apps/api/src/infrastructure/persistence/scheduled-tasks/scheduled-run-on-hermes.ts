import { c, rowDecoder, sql } from "@repo/sqlite";
import { OPEN_REQUEST } from "../requests/agent-status-sql";
import type { Db } from "../shared/tx";

const idRow = rowDecoder({ id: c.text });

/**
 * Ha uma execucao agendada aberta nas maos do Hermes, de qualquer pessoa: o que o Hermes grava pelo MCP sai como do
 * dono do MCP, seja quem for que tenha pedido. Nas maos dele e a que teve o turno enviado (`mayHaveActed`, que o worker
 * marca antes do envio e apaga quando ele comprovadamente nao chegou), nao a que ainda espera na fila.
 */
export async function isScheduledRunOnHermes(db: Db): Promise<boolean> {
  const open = await db.all(
    sql`SELECT id AS "id" FROM tasks
      WHERE kind = 'cron_run' AND deleted_at IS NULL AND status IN ${OPEN_REQUEST} AND data->>'route' = 'hermes'
        AND data->>'mayHaveActed'
      LIMIT 1`,
    idRow,
  );
  return open.length > 0;
}
