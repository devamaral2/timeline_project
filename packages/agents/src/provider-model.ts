/**
 * O modelo de um provedor do catalogo com a chave da pessoa, explicita (spec #434, ticket #479): o pi recebe a chave e um
 * contexto que nao le ambiente nem arquivos. A chave nunca vem de `process.env`; os cabecalhos que os SDKs leriam sozinhos
 * do ambiente sao removidos da requisicao. So o worker.
 */
import { type ModelSelection, ModelUnavailableError, type ResolvedModel } from "./builtin-model";
import type { CustomProvider } from "./custom-provider";
import { customOfferedProvider, customProviderRequest, isSubscriptionLogin } from "./custom-provider-pi";
import { canRefuseDataCollection } from "./model-catalog";
import { FREE_MODEL_PROVIDER } from "./model-decision";
import { offeredProviders } from "./offered-providers";
import { type Api, loadPi, type Model, type StreamFn } from "./pi";
import { createPublicFetch } from "./public-fetch";
import { explicitKeyFetch, isGoogleKeyRefusal, NO_AMBIENT_AUTH, openCodeRequest } from "./provider-key-check";

export interface ResolveProviderModelOptions {
  /** A chave que saiu do vault para esta execucao. */
  apiKey: string;
  /** O cadastro da pessoa, quando o provedor e uma API personalizada dela (ADR 0098): e ele, e nao o catalogo do pi, que vale. */
  custom?: CustomProvider | undefined;
  /** So dos testes: o servico de mentira. */
  fetch?: typeof globalThis.fetch;
  /** O provedor nao aceitou a chave (401; no Google, tambem o 400 `API_KEY_INVALID`). Esperado antes de o pi ler a resposta. */
  onKeyRefused?: () => unknown;
  /** O provedor aceita a chave, mas ela esta sem credito ou no limite de gasto. Esperado antes de o pi ler a resposta. */
  onNoCredit?: () => unknown;
  /** Com `noDataCollection`, nenhum provedor do modelo atende a exigencia. Esperado antes de o pi ler a resposta. */
  onDataPolicy?: () => unknown;
}

/**
 * O maximo de tokens de uma resposta (raciocinio incluido). Sem ele o pi pede o maximo do modelo, que chega perto de 1 milhao, e
 * o OpenRouter confere o saldo da chave contra o que foi pedido: um "oi" era recusado por falta de credito. Numa API personalizada
 * vale a resposta maxima que a pessoa cadastrou.
 */
export const MAX_REPLY_TOKENS = 64_000;

const withReplyLimit = (model: Model<Api>): Model<Api> => ({ ...model, maxTokens: Math.min(model.maxTokens, MAX_REPLY_TOKENS) });

/** Falta de credito: o 402, o 429 `insufficient_quota` (OpenAI) e o 400 de saldo baixo (Anthropic). */
export const isNoCreditRefusal = (status: number, body: string): boolean =>
  status === 402 || (status === 429 && body.includes("insufficient_quota")) || (status === 400 && body.includes("credit balance is too low"));

/** O OpenRouter tirou todos os provedores do modelo pela regra de dados; o 404 de outro motivo nao fala dela. */
const isDataPolicyRefusal = (status: number, body: string): boolean => status === 404 && /data policy/i.test(body);

/**
 * O corpo da chamada com as exigencias ao provedor (`provider`, a mesma nas duas APIs do OpenRouter). Um corpo que nao da para
 * reescrever nao sai: a chamada nunca vai sem a exigencia.
 */
function restrictedBody(body: unknown, rules: Readonly<Record<string, unknown>>): string {
  if (typeof body !== "string") throw new Error("The model request has no JSON body to restrict");
  const request = JSON.parse(body) as Record<string, unknown>;
  return JSON.stringify({ ...request, provider: { ...(request.provider as Record<string, unknown> | undefined), ...rules } });
}

/**
 * Resolve o modelo do pi com a chave dada e sem o ambiente: o provedor precisa ser um dos oferecidos e o modelo estar no
 * catalogo de conversa dele. Um provedor ou modelo fora disso e `ModelUnavailableError`.
 */
export async function resolveProviderModel(selection: ModelSelection, options: ResolveProviderModelOptions): Promise<ResolvedModel> {
  const { custom, apiKey } = options;
  const { noDataCollection = false } = selection;
  if (noDataCollection && !canRefuseDataCollection(selection.provider)) {
    throw new ModelUnavailableError(`The LLM provider "${selection.provider}" cannot be asked to refuse data collection`);
  }
  const [offered, pi] = await Promise.all([custom ? [await customOfferedProvider(custom)] : offeredProviders(), loadPi()]);
  const found = offered.find((item) => item.provider.id === selection.provider);
  if (!found) throw new ModelUnavailableError(`The LLM provider "${selection.provider}" is not one the agent runtime offers`);
  const model = found.models.find((item) => item.id === selection.model);
  if (!model) {
    throw new ModelUnavailableError(`The model "${selection.model}" is not in the catalog of the provider "${selection.provider}"`);
  }

  const models = pi.ai.createModels({ authContext: NO_AMBIENT_AUTH });
  models.setProvider(found.provider);
  const send = explicitKeyFetch(options.fetch ?? (custom ? createPublicFetch() : undefined));
  const fetch: typeof globalThis.fetch = async (input, init) => {
    // O pi trataria o login de assinatura de outro jeito: ele nao sai daqui.
    if (custom && isSubscriptionLogin(apiKey)) {
      await options.onKeyRefused?.();
      throw new Error("A subscription login is not an API key");
    }
    const response = await send(input, noDataCollection ? { ...init, body: restrictedBody(init?.body, { data_collection: "deny" }) } : init);
    const body = [400, 402, 404, 429].includes(response.status) ? await response.clone().text().catch(() => "") : "";
    if (response.status === 401 || isGoogleKeyRefusal(selection.provider, response.status, body)) await options.onKeyRefused?.();
    else if (isNoCreditRefusal(response.status, body)) await options.onNoCredit?.();
    else if (noDataCollection && isDataPolicyRefusal(response.status, body)) await options.onDataPolicy?.();
    return response;
  };
  const session = pi.ai.uuidv7();
  const streamFn: StreamFn = (wantedModel, context, streamOptions) =>
    models.streamSimple(wantedModel as Model<Api>, context, {
      ...streamOptions, apiKey, fetch, ...openCodeRequest(selection.provider, session, streamOptions?.sessionId), ...customProviderRequest(custom, apiKey),
    });
  return { model: custom ? model : withReplyLimit(model), streamFn };
}

/** Toda chamada do uso gratis sai assim: so um provedor que nao coleta dados e nao retem nada a atende. */
const FREE_PRIVACY = { data_collection: "deny", zdr: true } as const;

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
  const fetch: typeof globalThis.fetch = async (input, init) => send(input, { ...init, body: restrictedBody(init?.body, FREE_PRIVACY) });
  const streamFn: StreamFn = (wantedModel, context, streamOptions) =>
    models.streamSimple(wantedModel as Model<Api>, context, { ...streamOptions, apiKey: options.apiKey, fetch });
  return { model: withReplyLimit(model), streamFn };
}
