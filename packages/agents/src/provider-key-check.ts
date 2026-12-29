/**
 * A conferencia da chave de um provedor do catalogo (spec #434), pelo pi: a menor conversa que o provedor aceita. Nao ha
 * chamada de "quem sou eu" comum a todos, e a lista de modelos de varios e publica: aceitaria qualquer chave. So o worker.
 *
 * A chave entra explicita e o contexto do pi nao le ambiente nem arquivos.
 */
import type { CustomProvider } from "./custom-provider";
import { customOfferedProvider, customProviderRequest, isSubscriptionLogin } from "./custom-provider-pi";
import { offeredProviders, type OfferedProvider } from "./offered-providers";
import { type Api, loadPi, type Model } from "./pi";
import { createPublicFetch } from "./public-fetch";

/**
 * `unusable`, so de uma API personalizada: o servico respondeu, e a resposta mostra que o cadastro (endereco, formato ou modelo)
 * nao serve. Tentar de novo nao muda nada; quem muda e a pessoa.
 */
export type ProviderKeyCheck = "accepted" | "refused" | "unreachable" | "unusable";

export interface CheckProviderKeyOptions {
  /** O cadastro da pessoa, quando o provedor e uma API personalizada dela (ADR 0098). A conferencia usa o primeiro modelo. */
  custom?: CustomProvider | undefined;
  /** So dos testes: o servico de mentira. */
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
}

export const PROVIDER_CHECK_TIMEOUT_MS = 20_000;
/** O minimo que as APIs da OpenAI aceitam (`max_output_tokens`). */
const CHECK_MAX_TOKENS = 16;

/** Os SDKs leem sozinhos, do ambiente, a organizacao e o projeto da OpenAI e os mandariam a qualquer provedor. */
const AMBIENT_HEADERS = ["openai-organization", "openai-project"];

/** Um contexto de auth que nunca consulta o ambiente nem o disco: a chave so entra explicita. */
export const NO_AMBIENT_AUTH = { env: async () => undefined, fileExists: async () => false };

/** O `fetch` que vai ao provedor: sem os cabecalhos tirados do ambiente e sem seguir redirecionamento, que levaria a chave junto. */
export function explicitKeyFetch(base: typeof globalThis.fetch = globalThis.fetch): typeof globalThis.fetch {
  return async (input, init) => {
    const headers = new Headers(init?.headers);
    for (const name of AMBIENT_HEADERS) headers.delete(name);
    return base(input, { ...init, headers, redirect: "error" });
  };
}

/** Os dois servicos do OpenCode (o plano Go e o pago por uso) recusam com 400, antes de olhar a chave, o pedido sem a sessao. */
const OPENCODE_PROVIDERS: ReadonlySet<string> = new Set(["opencode", "opencode-go"]);

/**
 * O que um pedido ao OpenCode leva a mais, como a documentacao dele pede (https://opencode.ai/docs/console/go/): um id estavel por
 * conversa, que o pi manda em `x-opencode-session`, e o nome deste app, no lugar do nome do pi. `session` e o id de quem chama sem
 * conversa. Nos outros provedores, nada.
 */
export function openCodeRequest(providerId: string, session: string, sessionId?: string) {
  if (!OPENCODE_PROVIDERS.has(providerId)) return {};
  return { sessionId: sessionId ?? session, identity: { userAgent: { custom: "braid/1.0" } } };
}

/** O Google responde 400, e nao 401, a uma chave errada. */
export function isGoogleKeyRefusal(providerId: string, status: number, body: string): boolean {
  return providerId === "google" && status === 400 && body.includes("API_KEY_INVALID");
}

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
  if (status === 401 || status === 403 || isGoogleKeyRefusal(providerId, status, message)) return "refused";
  return "unreachable";
}

/** As respostas 4xx que falam do momento, e nao do pedido: prazo e limite de pedidos. */
const PASSING = new Set([408, 425, 429]);

/**
 * O endereco e os modelos de uma API personalizada sao os que a pessoa escreveu: um 404, um 400 ou uma pagina com 200 no lugar
 * da resposta de um modelo e um cadastro errado. So a resposta que o pi consegue ler prova que tudo serve.
 */
function customResultOf(status: number, failed: boolean): ProviderKeyCheck {
  if (status === 402) return "accepted";
  if (status === 401 || status === 403) return "refused";
  if (status >= 200 && status < 300) return failed ? "unusable" : "accepted";
  return status >= 400 && status < 500 && !PASSING.has(status) ? "unusable" : "unreachable";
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
  const { custom } = options;
  if (custom && isSubscriptionLogin(apiKey)) return "refused";
  try {
    const [offered, pi] = await Promise.all([custom ? [await customOfferedProvider(custom)] : offeredProviders(), loadPi()]);
    const found = offered.find((item) => item.provider.id === providerId);
    if (!found) return "unreachable";

    const models = pi.ai.createModels({ authContext: NO_AMBIENT_AUTH });
    models.setProvider(found.provider);

    let status: number | undefined;
    const send = explicitKeyFetch(options.fetch ?? (custom ? createPublicFetch() : undefined));
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const response = await send(input, init);
      status = response.status;
      return response;
    };

    const answer = await models.completeSimple(
      custom ? (found.models[0] as Model<Api>) : cheapestModel(found),
      { messages: [{ role: "user", content: "ok", timestamp: Date.now() }] },
      {
        apiKey, fetch, maxTokens: CHECK_MAX_TOKENS, maxRetries: 0, signal: AbortSignal.timeout(options.timeoutMs ?? PROVIDER_CHECK_TIMEOUT_MS),
        ...openCodeRequest(providerId, pi.ai.uuidv7()), ...customProviderRequest(custom, apiKey),
      },
    );
    if (status === undefined) return "unreachable";
    return custom ? customResultOf(status, answer.stopReason === "error") : resultOf(providerId, status, answer.errorMessage ?? "");
  } catch {
    return "unreachable";
  }
}
