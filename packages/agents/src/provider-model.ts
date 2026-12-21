/**
 * O modelo de um provedor do catalogo com a chave da pessoa, explicita (spec #434, ticket #479): o pi recebe a chave e um
 * contexto que nao le ambiente nem arquivos. A chave nunca vem de `process.env`; os cabecalhos que os SDKs leriam sozinhos
 * do ambiente sao removidos da requisicao. So o worker.
 */
import { type ModelSelection, ModelUnavailableError, type ResolvedModel } from "./builtin-model";
import { offeredProviders } from "./offered-providers";
import { type Api, loadPi, type Model, type StreamFn } from "./pi";
import { explicitKeyFetch, isGoogleKeyRefusal, NO_AMBIENT_AUTH } from "./provider-key-check";

export interface ResolveProviderModelOptions {
  /** A chave que saiu do vault para esta execucao. */
  apiKey: string;
  /** So dos testes: o servico de mentira. */
  fetch?: typeof globalThis.fetch;
  /** O provedor nao aceitou a chave (401; no Google, tambem o 400 `API_KEY_INVALID`). Esperado antes de o pi ler a resposta. */
  onKeyRefused?: () => unknown;
}

/**
 * Resolve o modelo do pi com a chave dada e sem o ambiente: o provedor precisa ser um dos oferecidos e o modelo estar no
 * catalogo de conversa dele. Um provedor ou modelo fora disso e `ModelUnavailableError`.
 */
export async function resolveProviderModel(selection: ModelSelection, options: ResolveProviderModelOptions): Promise<ResolvedModel> {
  const [offered, pi] = await Promise.all([offeredProviders(), loadPi()]);
  const found = offered.find((item) => item.provider.id === selection.provider);
  if (!found) throw new ModelUnavailableError(`The LLM provider "${selection.provider}" is not one the agent runtime offers`);
  const model = found.models.find((item) => item.id === selection.model);
  if (!model) {
    throw new ModelUnavailableError(`The model "${selection.model}" is not in the catalog of the provider "${selection.provider}"`);
  }

  const models = pi.ai.createModels({ authContext: NO_AMBIENT_AUTH });
  models.setProvider(found.provider);
  const send = explicitKeyFetch(options.fetch);
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const response = await send(input, init);
    const refused =
      response.status === 401 ||
      (response.status === 400 && isGoogleKeyRefusal(selection.provider, response.status, await response.clone().text().catch(() => "")));
    if (refused) await options.onKeyRefused?.();
    return response;
  };
  const streamFn: StreamFn = (wantedModel, context, streamOptions) =>
    models.streamSimple(wantedModel as Model<Api>, context, { ...streamOptions, apiKey: options.apiKey, fetch });
  return { model, streamFn };
}
