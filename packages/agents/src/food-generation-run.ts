import type { AgentsStore } from "./agents-store";
import { OpenRunLimitError } from "./open-run-limit";
import type { AgentRun } from "./records";

/**
 * A execucao que calcula os nutrientes de um alimento que nasceu `pending` (S14, S14b da #354). Quem a abre e a API e o worker,
 * cada um depois do commit que gravou o alimento; o handler do worker a executa. O que as duas pontas dividem mora aqui: o tipo,
 * a forma do `payload` e a regra de que o alimento e a chave de deduplicacao.
 */

/** O tipo da execucao (`agent_runs.kind`): o handler `food-generation` do worker a pega. */
export const FOOD_GENERATION_RUN_KIND = "food-generation";

/** O alimento que espera os nutrientes, como o dominio o entrega (`PendingFood`). */
export interface FoodGenerationRequest {
  id: string;
  userId: string;
  name: string;
  revision: number;
  projectId?: string | null;
  description: string;
  /** A execucao que criou o alimento (a proveniencia do artefato): o calculo entra na thread dela. */
  createdByRunId?: string | null;
}

/**
 * Abre a execucao do alimento, idempotente: a chave de deduplicacao e o id do artefato, entao chamar de novo (o lote
 * reenviado, a retomada, a varredura dos alimentos pendentes) devolve a mesma execucao, `created: false`. A revisao, o nome e
 * a descricao sao os do alimento gravado: o handler so escreve o resultado se ele ainda e esse.
 */
export async function startFoodGenerationRun(store: AgentsStore, food: FoodGenerationRequest): Promise<{ run: AgentRun; created: boolean }> {
  const { run, created } = await store.enqueueRun({
    userId: food.userId,
    kind: FOOD_GENERATION_RUN_KIND,
    payload: { artifactId: food.id, expectedRevision: food.revision, name: food.name, description: food.description },
    dedupeKey: food.id,
    // O alimento ja esta gravado quando isto roda, e a varredura repete: e do sistema, fora do teto.
    systemOwned: true,
    ...(food.projectId ? { projectId: food.projectId } : {}),
    ...(food.createdByRunId ? { originRunId: food.createdByRunId } : {}),
  });
  return { run, created };
}

/**
 * A porta da geracao dos nutrientes que o dominio chama depois do commit do alimento (`FoodGenerationRunsPort` de
 * `@repo/domain`, satisfeita por forma: este pacote nao importa o dominio), sobre o `agents.db`. A API e o worker a registram
 * cada um no seu `app.db`; a varredura dos alimentos pendentes do worker passa por ela tambem.
 */
export function createFoodGenerationRuns(store: AgentsStore): { start(food: FoodGenerationRequest): Promise<{ created: boolean; status: string }> } {
  return {
    async start(food) {
      try {
        const { run, created } = await startFoodGenerationRun(store, food);
        return { created, status: run.status };
      } catch (error) {
        // No teto de alimentos esperando os nutrientes: a pessoa nao ve erro, o alimento fica `pending` e a varredura o pega
        // quando uma execucao terminar.
        if (error instanceof OpenRunLimitError) return { created: false, status: "waiting" };
        throw error;
      }
    },
  };
}
