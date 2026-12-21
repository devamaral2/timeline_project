import type { FreeUsageSettings } from "./free-usage";
import type { ModelChoice } from "./model-catalog";
import { decideModel, type ModelStateSources, readModelState } from "./model-decision";
import type { UsageReservation } from "./usage-repository";

/** O pedido ao agente que vai nascer. */
export interface UsageRequest {
  userId: string;
  /** A escolha da conversa (a da mensagem, senao a gravada nela). */
  model?: ModelChoice | undefined;
  /** O Claude Code da assinatura responde o pedido (modo modelo, ADR 0037): a credencial e a da maquina. */
  claudeCode?: boolean;
}

/**
 * De quem e a credencial e qual o modelo de um pedido (spec #436, ADR 0068), para o registro de uso que nasce junto com a
 * execucao. Quem cria a execucao a chama (a API e, nos disparos e na transcricao pedida por um agente, o worker): a mesma
 * `decideModel` da execucao, com o uso gratis como terceira opcao. A chave do app so e usada quando o registro diz `free`.
 */
export type ReserveUsage = (request: UsageRequest) => Promise<UsageReservation>;

/** `free`: o uso gratis disponivel neste ambiente (`freeUsageSettings`); sem ele, nenhum pedido e gratis. */
export function createUsageReservation(sources: ModelStateSources, free: FreeUsageSettings | undefined): ReserveUsage {
  return async ({ userId, model, claudeCode }) => {
    if (claudeCode && model) return { credential: "own", provider: model.provider, model: model.model };
    const decision = decideModel({ ...(await readModelState(sources, userId)), conversation: model, free });
    if (free && decision.ok && decision.credential.owner === "app") {
      return { credential: "free", provider: decision.choice.provider, model: decision.choice.model, limit: free.limit };
    }
    const choice = "choice" in decision ? decision.choice : undefined;
    return { credential: "own", ...(choice ? { provider: choice.provider, model: choice.model } : {}) };
  };
}
