import type { FreeUsageSettings } from "./free-usage";
import type { ModelChoice } from "./model-catalog";
import { decideModel, FREE_MODEL_PROVIDER, FREE_PROVIDER, type ModelStateSources, readModelState } from "./model-decision";
import type { UsageReservation } from "./usage-repository";

/** O pedido ao agente que vai nascer. */
export interface UsageRequest {
  userId: string;
  /** A escolha da conversa (a da mensagem, senao a gravada nela). */
  model?: ModelChoice | undefined;
  /** O Claude Code da assinatura responde o pedido (modo modelo, ADR 0037): a credencial e a da maquina. */
  claudeCode?: boolean;
  /**
   * A pessoa e administradora, como o auth disse (#488, #492). `undefined`: o pedido nao tem identidade (o disparo agendado, a
   * transcricao que um agente pede), e quem decide e `options.isAdmin`. Nunca vem do corpo do pedido.
   */
  admin?: boolean | undefined;
}

/** A escolha de um modelo do app que nao e o gratis, por quem nao e administrador (spec #436, #492): nada e criado. */
export const ADMIN_ONLY_MODEL_CODE = "admin_only_model";

export class AdminOnlyModelError extends Error {
  readonly code = ADMIN_ONLY_MODEL_CODE;
  constructor() {
    super("Only an administrator can use a model other than the free one with the app key");
    this.name = "AdminOnlyModelError";
  }
}

/** O texto para a pessoa do pedido que `AdminOnlyModelError` recusou. */
export const ADMIN_ONLY_MODEL_MESSAGE = "Este modelo só vale para quem administra o app. Escolha o modelo grátis ou salve a chave de um provedor em Configurações → Modelos e agentes.";

/**
 * De quem e a credencial e qual o modelo de um pedido (spec #436, ADR 0068), para o registro de uso que nasce junto com a
 * execucao. Quem cria a execucao a chama (a API e, nos disparos e na transcricao pedida por um agente, o worker): a mesma
 * `decideModel` da execucao, com o uso gratis como terceira opcao. A chave do app so e usada quando o registro diz `free` ou
 * `admin`.
 */
export type ReserveUsage = (request: UsageRequest) => Promise<UsageReservation>;

export interface UsageReservationOptions {
  /**
   * Quem diz se a pessoa e administradora quando o pedido nao traz o papel: o auth, pela porta interna (#492). So e chamada se
   * a chave do app entra em jogo; falhar ou nao existir e "nao" (pessoa comum).
   */
  isAdmin?: ((userId: string) => Promise<boolean>) | undefined;
}

/** `free`: o uso gratis disponivel neste ambiente (`freeUsageSettings`); sem ele, nenhum pedido e gratis. */
export function createUsageReservation(sources: ModelStateSources, free: FreeUsageSettings | undefined, options: UsageReservationOptions = {}): ReserveUsage {
  /** Na duvida, pessoa comum: sem o papel no pedido e sem pergunta que responda "sim", nao e administradora. */
  const adminOf = async ({ userId, admin }: UsageRequest): Promise<boolean> => {
    if (admin !== undefined) return admin;
    try {
      return (await options.isAdmin?.(userId)) === true;
    } catch {
      return false;
    }
  };

  return async (request) => {
    const { userId, model, claudeCode } = request;
    if (claudeCode && model) return { credential: "own", provider: model.provider, model: model.model };
    // Outro modelo do OpenRouter com a chave do app: so do administrador. A pessoa comum nao o ganha nem pedindo.
    if (free && model?.provider === FREE_PROVIDER && model.model !== free.model) {
      if (!(await adminOf(request))) throw new AdminOnlyModelError();
      return { credential: "admin", provider: FREE_MODEL_PROVIDER, model: model.model };
    }
    const decision = decideModel({ ...(await readModelState(sources, userId)), conversation: model, free });
    if (free && decision.ok && decision.credential.owner === "app") {
      // O administrador nao gasta vaga nem tem limite; a pessoa comum toma a vaga do total dela.
      if (await adminOf(request)) return { credential: "admin", provider: decision.choice.provider, model: decision.choice.model };
      return { credential: "free", provider: decision.choice.provider, model: decision.choice.model, limit: free.limit };
    }
    const choice = "choice" in decision ? decision.choice : undefined;
    return { credential: "own", ...(choice ? { provider: choice.provider, model: choice.model } : {}) };
  };
}
