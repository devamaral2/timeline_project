/**
 * O modelo de um provedor do catalogo com a chave da pessoa, explicita (spec #434, ticket #479): o pi recebe a chave e um
 * contexto que nao le ambiente nem arquivos. A chave nunca vem de `process.env`; os cabecalhos que os SDKs leriam sozinhos
 * do ambiente sao removidos da requisicao.
 */
import { type ModelSelection, ModelUnavailableError, type ResolvedModel } from "./builtin-model";
import { offeredProviders } from "./offered-providers";
import { type Api, loadPi, type Model, type StreamFn } from "./pi";

/** O minimo de uma resposta HTTP que o chamador pode querer olhar (o status 401 vira recusa da chave). */
export interface ProviderModelResponse {
  status: number;
}

export interface ResolveProviderModelOptions {
  /** A chave que saiu do vault para esta execucao. */
  apiKey: string;
  /** So dos testes: o servico de mentira. */
  fetch?: typeof globalThis.fetch;
  /** Chamado em cada resposta HTTP, inclusive as de erro (antes de o SDK repetir ou desistir). */
  onResponse?: (response: ProviderModelResponse, model: Model<Api>) => void | Promise<void>;
}

/** Os SDKs leem sozinhos, do ambiente, a organizacao e o projeto da OpenAI e os mandariam a qualquer provedor. */
const AMBIENT_HEADERS = ["openai-organization", "openai-project"];

/** Um contexto de auth que nunca consulta o ambiente nem o disco. */
const NO_AMBIENT_AUTH = { env: async () => undefined, fileExists: async () => false };

/**
 * Resolve o modelo do pi com a chave dada e sem o ambiente: o provedor precisa ser um dos oferecidos e o modelo estar no
 * catalogo de conversa dele. Um provedor ou modelo fora disso e `ModelUnavailableError`.
 */
export async function resolveProviderModel(
  selection: ModelSelection,
  options: ResolveProviderModelOptions,
): Promise<ResolvedModel> {
  const [offered, pi] = await Promise.all([offeredProviders(), loadPi()]);
  const found = offered.find((item) => item.provider.id === selection.provider);
  if (!found) throw new ModelUnavailableError(`The LLM provider "${selection.provider}" is not one the agent runtime offers`);
  const model = found.models.find((item) => item.id === selection.model);
  if (!model) {
    throw new ModelUnavailableError(`The model "${selection.model}" is not in the catalog of the provider "${selection.provider}"`);
  }

  const models = pi.ai.createModels({ authContext: NO_AMBIENT_AUTH });
  models.setProvider(found.provider);
  const baseFetch = options.fetch ?? globalThis.fetch;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    for (const name of AMBIENT_HEADERS) headers.delete(name);
    return baseFetch(input, { ...init, headers, redirect: "error" });
  };
  const streamFn: StreamFn = (wantedModel, context, streamOptions) => {
    const responseHooks = streamOptions?.onResponse;
    return models.streamSimple(wantedModel as Model<Api>, context, {
      ...streamOptions,
      apiKey: options.apiKey,
      fetch,
      onResponse: async (response, responseModel) => {
        await responseHooks?.(response, responseModel);
        await options.onResponse?.(response, responseModel);
      },
    });
  };
  return { model, streamFn };
}
