import type { Artifact } from "../entities/artifact.entity";

/**
 * O alimento que espera os nutrientes: o que a execucao `food-generation` precisa saber dele. A revisao, o nome e a
 * descricao sao os que a gravacao deixou: o worker so grava o resultado se o alimento ainda e esse (conferido de novo na
 * transacao da escrita).
 */
export type PendingFood = Pick<Artifact, "id" | "name" | "revision"> & {
  userId: string;
  projectId?: string | null;
  description: string;
  /** A execucao que criou o alimento (proveniencia): o calculo dos nutrientes entra na thread dela. */
  createdByRunId?: string | null;
};

/**
 * A porta da geracao dos nutrientes sobre os agentes (S14b da #354, D11): abre a execucao `food-generation` do alimento no
 * `agents.db`, idempotente por alimento (o id do artefato e a chave de deduplicacao): chamar de novo (o lote reenviado, a
 * varredura dos alimentos pendentes) devolve a mesma execucao. Quem a implementa e o worker e a API, cada um sobre o seu
 * acesso ao `agents.db`; o dominio so a chama depois do commit que gravou o alimento.
 */
export interface FoodGenerationRunsPort {
  /**
   * `created: false`: o alimento ja tinha a execucao (aberta ou terminada), e e ela que vale. `status` e o da execucao que
   * vale (`queued`, `running`, `succeeded`, `failed`, `cancelled`): a varredura fecha como falho o alimento cuja execucao
   * terminou falha ou cancelada sem o handler o ter fechado. `status: "waiting"` (com `created: false`): a pessoa ja tem o
   * teto de alimentos esperando os nutrientes; nenhuma execucao foi aberta e a varredura tenta de novo depois.
   */
  start(food: PendingFood): Promise<{ created: boolean; status?: string }>;
}
