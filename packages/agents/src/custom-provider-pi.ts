/**
 * Uma API personalizada (ADR 0098) como um provedor do pi: o mesmo caminho dos do catalogo, com o endereco e os modelos que a
 * pessoa cadastrou. So o worker.
 */
import type { CustomProvider } from "./custom-provider";
import type { OfferedProvider } from "./offered-providers";
import { type Api, loadPi, type Model } from "./pi";

type ProviderStreams = import("@earendil-works/pi-ai", { with: { "resolution-mode": "import" } }).ProviderStreams;

const STREAMS: Record<CustomProvider["api"], () => Promise<ProviderStreams>> = {
  "openai-completions": async () => (await import("@earendil-works/pi-ai/api/openai-completions.lazy")).openAICompletionsApi(),
  "openai-responses": async () => (await import("@earendil-works/pi-ai/api/openai-responses.lazy")).openAIResponsesApi(),
  "anthropic-messages": async () => (await import("@earendil-works/pi-ai/api/anthropic-messages.lazy")).anthropicMessagesApi(),
};

const FREE_OF_COST = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

export async function customOfferedProvider(custom: CustomProvider): Promise<OfferedProvider> {
  const [pi, streams] = await Promise.all([loadPi(), STREAMS[custom.api]()]);
  const models = custom.models.map(
    (model): Model<Api> => ({
      id: model.id,
      name: model.name,
      api: custom.api,
      provider: custom.id,
      baseUrl: custom.baseUrl,
      reasoning: model.reasoning,
      input: model.images ? ["text", "image"] : ["text"],
      cost: FREE_OF_COST,
      contextWindow: model.contextWindow,
      maxTokens: model.maxTokens,
    }),
  );
  const provider = pi.ai.createProvider({
    id: custom.id,
    name: custom.name,
    baseUrl: custom.baseUrl,
    // So a chave que chega explicita na chamada: aqui nao ha de onde ler outra.
    auth: { apiKey: { name: custom.name, resolve: async ({ credential }) => (credential?.key ? { auth: { apiKey: credential.key } } : undefined) } },
    models,
    api: streams,
  });
  return { provider, models };
}

/**
 * O que toda chamada a uma API personalizada leva a mais: o nome deste app no lugar do nome do pi e, com `authHeader`, a chave
 * tambem como `Bearer` (as APIs da OpenAI ja a mandam assim; a da Anthropic manda em `x-api-key`).
 */
export function customProviderRequest(custom: CustomProvider | undefined, apiKey: string) {
  if (!custom) return {};
  return {
    identity: { userAgent: { custom: "braid/1.0" } },
    ...(custom.authHeader ? { headers: { Authorization: `Bearer ${apiKey}` } } : {}),
  };
}

/**
 * O login da assinatura do Claude, que o pi mandaria com o nome do Claude Code: os termos nao o aceitam no servidor de um app
 * (ADR 0072), e um endereco escrito pela pessoa nao abre essa porta.
 */
export const isSubscriptionLogin = (apiKey: string): boolean => apiKey.includes("sk-ant-oat");
