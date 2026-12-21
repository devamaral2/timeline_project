import type { ModelEffort } from "./model-catalog";
import type { Api, Model, StreamFn } from "./pi";

type ProvidersModule = typeof import("@earendil-works/pi-ai/providers/all", { with: { "resolution-mode": "import" } });

/** Qual modelo do catalogo do pi-ai o agente usa: o provedor (`openrouter`, `anthropic`...) e o id do modelo nele. */
export interface ModelSelection {
  provider: string;
  model: string;
}

export interface ResolvedModel {
  model: Model<Api>;
  /** Como o modelo e chamado; as credenciais saem do ambiente do processo, pela resolucao do proprio pi-ai. */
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

export interface ResolveBuiltinOptions {
  /**
   * Aceita um modelo do OpenRouter que o catalogo embutido do pi ainda nao tem. A lista do seletor vem da API do
   * OpenRouter, que anda na frente do pi: o modelo e chamado como os demais do OpenRouter, sem tarifa (custo zero) e
   * sem raciocinio. Fora do OpenRouter, ou sem a opcao, um modelo desconhecido continua recusado.
   */
  unlistedOpenRouter?: boolean;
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

/**
 * Acha o modelo no catalogo dos provedores embutidos do pi-ai e confere que ha credencial para ele, para recusar com
 * clareza antes de a execucao comecar a falhar em cada chamada. So o worker carrega isto: a API nunca.
 */
export async function resolveBuiltinModel(
  selection: ModelSelection,
  options: ResolveBuiltinOptions = {},
): Promise<ResolvedModel> {
  const { builtinModels } = await loadProviders();
  const models = builtinModels();
  const provider = models.getProvider(selection.provider);
  if (!provider) {
    throw new ModelUnavailableError(`The LLM provider "${selection.provider}" is not one the agent runtime knows`);
  }
  const template = options.unlistedOpenRouter && selection.provider === "openrouter" ? models.getModels("openrouter")[0] : undefined;
  const model =
    models.getModel(selection.provider, selection.model) ??
    (template
      ? ({
          ...template,
          id: selection.model,
          name: selection.model,
          reasoning: false,
          thinkingLevelMap: undefined,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        } as typeof template)
      : undefined);
  if (!model) {
    throw new ModelUnavailableError(`The model "${selection.model}" is not in the catalog of the provider "${selection.provider}"`);
  }
  let auth: Awaited<ReturnType<typeof models.getAuth>>;
  try {
    auth = await models.getAuth(model);
  } catch (error) {
    throw new ModelUnavailableError(
      `The credentials of the provider "${selection.provider}" could not be resolved: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!auth) {
    throw new ModelUnavailableError(`The provider "${selection.provider}" has no credentials configured in the worker environment`);
  }
  return { model, streamFn: models.streamSimple.bind(models) };
}
