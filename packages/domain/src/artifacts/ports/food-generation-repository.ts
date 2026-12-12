import type { Artifact } from "../entities/artifact.entity";
import type { ArtifactModel } from "../value-objects/artifact-model";
import type { FoodData } from "../types/food-data";
import type { PendingFood } from "./food-generation-runs";

/** O que o usuario escreveu, guardado quando o alimento foi inserido. Nunca lido de outro alimento. */
export interface FoodGenerationPayload {
  artifactId: string;
  userId: string;
  expectedRevision: number;
  description: string;
  name: string;
}

export type FoodGenerationOutcome = "completed" | "skipped" | "failed";

export interface FoodGenerationRepository {
  findById(artifactId: string): Promise<Artifact | null>;
  /**
   * Grava os nutrientes calculados se o alimento ainda esta na revisao em que
   * a geracao foi pedida; `data` nulo so registra que a geracao foi pulada.
   * A escrita e o encerramento do pedido de construcao acontecem na mesma
   * transacao. Devolve se o alimento foi alterado.
   */
  finishFoodGeneration(
    payload: FoodGenerationPayload,
    data: FoodData | null,
    outcome: FoodGenerationOutcome,
    /** A IA que calculou; sem ela, fica a que o alimento ja tinha. */
    model?: ArtifactModel,
  ): Promise<boolean>;
}

/** A consulta dos alimentos que ainda esperam os nutrientes: a varredura do worker repara os que ficaram sem execucao. */
export interface PendingFoodQuery {
  /**
   * Os alimentos vivos de usuario que ainda esperam os nutrientes, gravados ate `updatedBefore` (a carencia que deixa
   * a abertura direta da execucao chegar primeiro), em ordem de id, depois de `afterId`. A varredura do worker pagina por aqui.
   */
  listPendingFoods(options: { updatedBefore: Date; afterId?: string; limit: number }): Promise<PendingFood[]>;
}
