import type { FoodGenerationRepository, FoodGenerationRunsPort } from "@repo/domain";

/** Quanto tempo o alimento pendente espera pela abertura direta (depois do commit) antes de a varredura abrir a execucao. */
export const PENDING_FOOD_GRACE_MS = 60 * 1000;
const DEFAULT_PAGE_SIZE = 100;
/** Teto de paginas por varredura: 5000 alimentos pendentes ao mesmo tempo nao existem; o teto so impede um laco sem fim. */
const MAX_PAGES = 50;

export interface SweepPendingFoodsOptions {
  foods: Pick<FoodGenerationRepository, "listPendingFoods">;
  runs: FoodGenerationRunsPort;
  /** Quantos alimentos por pagina. */
  pageSize?: number;
  clock?: () => Date;
}

/**
 * Uma varredura (S14b da #354): o alimento `pending` do `app.db` que ja esta ha mais de `PENDING_FOOD_GRACE_MS` gravado e nao
 * tem a execucao `food-generation` ganha uma. A queda entre o commit do alimento e a abertura da execucao (a ordem e depois do
 * commit, D11) deixa exatamente isto. Idempotente: a porta usa o id do alimento como chave de deduplicacao, entao o que ja tem
 * execucao, aberta ou terminada, volta a mesma e nao e contado como aberto. Limitada: paginas de `pageSize`, ate `MAX_PAGES`.
 */
export class SweepPendingFoodsUseCase {
  constructor(private readonly options: SweepPendingFoodsOptions) {}

  async execute(): Promise<{ started: number; existing: number }> {
    const { foods, runs } = this.options;
    const now = this.options.clock?.() ?? new Date();
    const updatedBefore = new Date(now.getTime() - PENDING_FOOD_GRACE_MS);
    const limit = this.options.pageSize ?? DEFAULT_PAGE_SIZE;
    let started = 0;
    let existing = 0;
    let afterId: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const batch = await foods.listPendingFoods({ updatedBefore, ...(afterId ? { afterId } : {}), limit });
      for (const food of batch) {
        const { created } = await runs.start(food);
        if (created) started++;
        else existing++;
      }
      if (batch.length < limit) break;
      afterId = batch[batch.length - 1].id;
    }
    return { started, existing };
  }
}
