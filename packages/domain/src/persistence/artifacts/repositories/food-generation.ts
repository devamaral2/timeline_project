import { c, rowDecoder, sql, type SqlFragment } from "@repo/sqlite";
import { isPendingFood, type Artifact, type FoodGenerationRunsPort, type PendingFood } from "../../..";
import type { Db, Tx } from "../../shared/tx";

/** O tipo do job do pipeline antigo (`app.db`): so o consumidor que ainda esvazia o que ficou na fila no deploy o usa. */
export const FOOD_GENERATION_JOB = "food-generation";

const pendingFoodRow = rowDecoder({
  id: c.text,
  userId: c.text,
  name: c.text,
  revision: c.integer,
  projectId: c.text.nullable(),
  description: c.text,
});

/** Os alimentos vivos de usuario que ainda esperam os nutrientes, no estado em que o banco os tem agora. */
export async function selectPendingFoods(db: Pick<Db | Tx, "all">, where: SqlFragment, limit: number): Promise<PendingFood[]> {
  const rows = await db.all(
    sql`SELECT id, user_id AS "userId", name, revision, project_id AS "projectId", data->>'description' AS description
        FROM artifacts
        WHERE type = 'food' AND deleted_at IS NULL AND user_id IS NOT NULL
          AND data->'generation'->>'status' = 'pending' ${where}
        ORDER BY id LIMIT ${limit}`,
    pendingFoodRow,
  );
  return rows;
}

interface Registration {
  runs: FoodGenerationRunsPort;
  report: (error: unknown) => void;
}

/** A porta de cada banco: o dominio abre a execucao no banco em que o alimento foi gravado, seja qual for o caminho de escrita. */
const registrations = new WeakMap<Db, Registration>();

/**
 * Liga a abertura da execucao `food-generation` a um banco: todo alimento que nasce `pending` nele (repositorio de
 * artefatos ou de tarefas, lote do agente, serie) pede a execucao depois do commit que o gravou. Falhar em abrir (o
 * `agents.db` fora do ar) nao desfaz nem falha a gravacao: o erro vai para `report` e a varredura dos alimentos pendentes
 * sem execucao do worker repara. Sem registro, o banco grava e a varredura cobre.
 */
export function useFoodGenerationRuns(
  database: Db,
  runs: FoodGenerationRunsPort,
  report: (error: unknown) => void = (error) => console.warn("[food-generation] a execucao nao foi aberta", error),
): void {
  registrations.set(database, { runs, report });
}

/**
 * Agenda a abertura da execucao do alimento para depois do commit da transacao (D11 da #354: depois, porque o handler
 * termina `skipped` quando o alimento ainda nao esta gravado). O que e lido no commit e a linha gravada, nao a entidade em
 * memoria: o projeto e a revisao saem de tudo o que a transacao fez com ela.
 */
export function scheduleFoodGeneration(tx: Tx, artifact: Pick<Artifact, "id" | "type" | "userId" | "data">): void {
  if (!isPendingFood(artifact)) return;
  tx.afterCommit(async (database) => {
    const registration = registrations.get(database);
    if (!registration) return;
    try {
      const [food] = await selectPendingFoods(database, sql`AND id = ${artifact.id}`, 1);
      if (food) await registration.runs.start(food);
    } catch (error) {
      registration.report(error);
    }
  });
}
