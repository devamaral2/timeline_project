import type { ModelEffort } from "./model-catalog";
import type { Api, Model, StreamFn } from "./pi";

type ProvidersModule = typeof import("@earendil-works/pi-ai/providers/all", { with: { "resolution-mode": "import" } });

/** Qual modelo do catalogo do pi-ai o agente usa: o provedor (`openrouter`, `anthropic`...) e o id do modelo nele. */
export interface ModelSelection {
  provider: string;
  model: string;
  /** So um provedor que nao coleta dados pode atender (`ModelChoice.noDataCollection`). */
  noDataCollection?: boolean;
}

export interface ResolvedModel {
  model: Model<Api>;
  /** Como o modelo e chamado; a credencial e a da pessoa, explicita (`resolveProviderModel`), nunca a do ambiente do processo. */
  streamFn: StreamFn;
}

/** O modelo pronto para chamar e o esforco que o usuario escolheu (`completeStructured({ model, effort })`). */
export interface ResolvedChoice extends ResolvedModel {
  effort: ModelEffort;
}

/** O modelo pedido nao pode ser usado: nao existe no catalogo ou o provedor nao tem credencial. Uma nova tentativa nao muda isso. */
export class ModelUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModelUnavailableError";
  }
}

let loading: Promise<ProvidersModule> | undefined;

/** Os provedores embutidos do pi-ai, carregados uma vez (so ESM). */
export function loadProviders(): Promise<ProvidersModule> {
  loading ??= import("@earendil-works/pi-ai/providers/all").catch((error: unknown) => {
    loading = undefined;
    throw error;
  });
  return loading;
}
