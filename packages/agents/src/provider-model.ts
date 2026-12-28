/**
 * O modelo de um provedor do catalogo com a chave da pessoa, explicita (spec #434, ticket #479): o pi recebe a chave e um
 * contexto que nao le ambiente nem arquivos. A chave nunca vem de `process.env`; os cabecalhos que os SDKs leriam sozinhos
 * do ambiente sao removidos da requisicao. So o worker.
 */
import { type ModelSelection, ModelUnavailableError, type ResolvedModel } from "./builtin-model";
import { customOfferedProvider } from "./custom-provider";
import type { CustomProviderDefinition } from "./custom-provider-catalog";
import { FREE_MODEL_PROVIDER } from "./model-decision";
import { offeredProviders } from "./offered-providers";
import { type Api, loadPi, type Model, type StreamFn } from "./pi";
import { explicitKeyFetch, isGoogleKeyRefusal, NO_AMBIENT_AUTH, openCodeRequest } from "./provider-key-check";
import { createPublicFetch } from "./public-fetch";

export interface ResolveProviderModelOptions {
  /** A chave que saiu do vault para esta execucao. */
  apiKey: string;
  /** O provedor que a pessoa acrescentou (ADR 0098), quando e ele o da escolha: o endereco e dela, e o pedido sai por `createPublicFetch`. */
  custom?: CustomProviderDefinition | undefined;
  /** So dos testes: o servico de mentira. */
  fetch?: typeof globalThis.fetch;
  /** O provedor nao aceitou a chave (401; no Google, tambem o 400 `API_KEY_INVALID`). Esperado antes de o pi ler a resposta. */
  onKeyRefused?: () => unknown;
  /** O provedor aceita a chave, mas ela esta sem credito ou no limite de gasto. Esperado antes de o pi ler a resposta. */
  onNoCredit?: () => unknown;
}

/**
 * O maximo de tokens de uma resposta (raciocinio incluido). Sem ele o pi pede o maximo do modelo, que chega perto de 1 milhao, e
 * o OpenRouter confere o saldo da chave contra o que foi pedido: um "oi" era recusado por falta de credito.
 */
export const MAX_REPLY_TOKENS = 64_000;

const withReplyLimit = (model: Model<Api>): Model<Api> => ({ ...model, maxTokens: Math.min(model.maxTokens, MAX_REPLY_TOKENS) });

/** Falta de credito: o 402, o 429 `insufficient_quota` (OpenAI) e o 400 de saldo baixo (Anthropic). */
export const isNoCreditRefusal = (status: number, body: string): boolean =>
  status === 402 || (status === 429 && body.includes("insufficient_quota")) || (status === 400 && body.includes("credit balance is too low"));

/**
 * Resolve o modelo do pi com a chave dada e sem o ambiente: o provedor precisa ser um dos oferecidos, ou o que a pessoa
 * acrescentou (`custom`), e o modelo estar no catalogo de conversa dele. Um provedor ou modelo fora disso e `ModelUnavailableError`.
 */
export async function resolveProviderModel(selection: ModelSelection, options: ResolveProviderModelOptions): Promise<ResolvedModel> {
  const [offered, pi] = await Promise.all([options.custom ? [await customOfferedProvider(options.custom)] : offeredProviders(), loadPi()]);
  const found = offered.find((item) => item.provider.id === selection.provider);
  if (!found) throw new ModelUnavailableError(`The LLM provider "${selection.provider}" is not one the agent runtime offers`);
  const model = found.models.find((item) => item.id === selection.model);
  if (!model) {
    throw new ModelUnavailableError(`The model "${selection.model}" is not in the catalog of the provider "${selection.provider}"`);
  }

  const models = pi.ai.createModels({ authContext: NO_AMBIENT_AUTH });
  models.setProvider(found.provider);
  const send = explicitKeyFetch(options.fetch ?? (options.custom ? createPublicFetch() : undefined));
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const response = await send(input, init);
    const body = [400, 402, 429].includes(response.status) ? await response.clone().text().catch(() => "") : "";
    if (response.status === 401 || isGoogleKeyRefusal(selection.provider, response.status, body)) await options.onKeyRefused?.();
    else if (isNoCreditRefusal(response.status, body)) await options.onNoCredit?.();
    return response;
  };
  const session = pi.ai.uuidv7();
  const streamFn: StreamFn = (wantedModel, context, streamOptions) =>
    models.streamSimple(wantedModel as Model<Api>, context, {
      ...streamOptions, apiKey: options.apiKey, fetch, ...openCodeRequest(selection.provider, session, streamOptions?.sessionId),
    });
  return { model: withReplyLimit(model), streamFn };
}

/** Toda chamada do uso gratis sai assim: so um provedor que nao coleta dados e nao retem nada a atende. */
const FREE_PRIVACY = { data_collection: "deny", zdr: true } as const;

/** O corpo da chamada com as exigencias de privacidade. Um corpo que nao da para reescrever nao sai. */
function privateBody(body: unknown): string {
  if (typeof body !== "string") throw new Error("The free model request has no JSON body to restrict");
  return JSON.stringify({ ...(JSON.parse(body) as Record<string, unknown>), provider: FREE_PRIVACY });
}

/**
 * O modelo do uso gratis (spec #436, ADR 0068): o OpenRouter com a chave do app, explicita e sem o ambiente. Um modelo que o
 * catalogo do pi ainda nao tem (um apelido novo) roda como um modelo sem raciocinio e sem preco conhecido. So o worker, e so
 * para uma execucao registrada como gratis.
 */
export async function resolveFreeModel(modelId: string, options: Pick<ResolveProviderModelOptions, "apiKey" | "fetch">): Promise<ResolvedModel> {
  const [offered, pi] = await Promise.all([offeredProviders(), loadPi()]);
  const found = offered.find((item) => item.provider.id === FREE_MODEL_PROVIDER);
  const known = found?.models.find((item) => item.id === modelId);
  const template = found?.models.find((item) => item.api === "openai-completions");
  if (!found || !(known ?? template)) throw new ModelUnavailableError(`The model "${modelId}" cannot be run on ${FREE_MODEL_PROVIDER}`);
  const model = known ?? {
    ...(template as Model<Api>),
    id: modelId,
    name: modelId,
    reasoning: false,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  };

  const models = pi.ai.createModels({ authContext: NO_AMBIENT_AUTH });
  models.setProvider(found.provider);
  const send = explicitKeyFetch(options.fetch);
  const fetch: typeof globalThis.fetch = async (input, init) => send(input, { ...init, body: privateBody(init?.body) });
  const streamFn: StreamFn = (wantedModel, context, streamOptions) =>
    models.streamSimple(wantedModel as Model<Api>, context, { ...streamOptions, apiKey: options.apiKey, fetch });
  return { model: withReplyLimit(model), streamFn };
}
