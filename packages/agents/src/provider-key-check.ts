/**
 * A conferencia da chave de um provedor do catalogo (spec #434), pelo pi: a menor conversa que o provedor aceita. Nao ha
 * chamada de "quem sou eu" comum a todos, e a lista de modelos de varios e publica: aceitaria qualquer chave. So o worker.
 *
 * A chave entra explicita e o contexto do pi nao le ambiente nem arquivos.
 */
import { offeredProviders, type OfferedProvider } from "./offered-providers";
import { type Api, loadPi, type Model } from "./pi";

export type ProviderKeyCheck = "accepted" | "refused" | "unreachable";

export interface CheckProviderKeyOptions {
  /** So dos testes: o servico de mentira. */
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
}

export const PROVIDER_CHECK_TIMEOUT_MS = 20_000;
/** O minimo que as APIs da OpenAI aceitam (`max_output_tokens`). */
const CHECK_MAX_TOKENS = 16;

/** Os SDKs leem sozinhos, do ambiente, a organizacao e o projeto da OpenAI e os mandariam a qualquer provedor. */
const AMBIENT_HEADERS = ["openai-organization", "openai-project"];

/**
 * O mais barato dos pagos: um modelo de custo zero pode responder sem conferir a chave ou ser de acesso restrito, como os
 * `contributor`. Um provedor de assinatura tem tudo em zero, e ai vale qualquer um.
 */
function cheapestModel({ models }: OfferedProvider): Model<Api> {
  const price = (model: Model<Api>) => model.cost.input + model.cost.output;
  const open = models.filter((model) => !model.id.includes("contributor"));
  const paid = open.filter((model) => price(model) > 0);
  const candidates = paid.length > 0 ? paid : open.length > 0 ? open : models;
  return [...candidates].sort((left, right) => price(left) - price(right) || left.id.localeCompare(right.id))[0] as Model<Api>;
}

function resultOf(providerId: string, status: number, message: string): ProviderKeyCheck {
  // 402: a chave passou e a conta esta sem credito.
  if ((status >= 200 && status < 300) || status === 402) return "accepted";
  if (status === 401 || status === 403) return "refused";
  // O Google responde 400, e nao 401, a uma chave errada.
  if (providerId === "google" && status === 400 && message.includes("API_KEY_INVALID")) return "refused";
  return "unreachable";
}

/**
 * Nunca lanca, e nada do que o provedor respondeu sai daqui: ele pode devolver a chave na mensagem de erro. Um provedor
 * fora do catalogo nao e chamado.
 */
export async function checkProviderKey(
  providerId: string,
  apiKey: string,
  options: CheckProviderKeyOptions = {},
): Promise<ProviderKeyCheck> {
  try {
    const [offered, pi] = await Promise.all([offeredProviders(), loadPi()]);
    const found = offered.find((item) => item.provider.id === providerId);
    if (!found) return "unreachable";

    const models = pi.ai.createModels({ authContext: { env: async () => undefined, fileExists: async () => false } });
    models.setProvider(found.provider);

    let status: number | undefined;
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const headers = new Headers(init?.headers);
      for (const name of AMBIENT_HEADERS) headers.delete(name);
      // Um redirecionamento levaria o cabecalho com a chave a outro endereco.
      const response = await (options.fetch ?? globalThis.fetch)(input, { ...init, headers, redirect: "error" });
      status = response.status;
      return response;
    };

    const answer = await models.completeSimple(
      cheapestModel(found),
      { messages: [{ role: "user", content: "ok", timestamp: Date.now() }] },
      { apiKey, fetch, maxTokens: CHECK_MAX_TOKENS, maxRetries: 0, signal: AbortSignal.timeout(options.timeoutMs ?? PROVIDER_CHECK_TIMEOUT_MS) },
    );
    return status === undefined ? "unreachable" : resultOf(providerId, status, answer.errorMessage ?? "");
  } catch {
    return "unreachable";
  }
}
