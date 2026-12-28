import type { CustomProviderDefinition } from "./custom-provider-catalog";
import type { OfferedProvider } from "./offered-providers";
import { type Api, loadPi, type Model } from "./pi";

/** Os numeros de um modelo de quem so se sabe o identificador: cabem nos modelos de conversa de hoje. */
const CONTEXT_WINDOW = 128_000;
const MAX_TOKENS = 16_384;

/**
 * O provedor do pi para um que a pessoa acrescentou (ADR 0098): a API de conversas da OpenAI no endereco dela, so com o que todo
 * servico compativel aceita. A chave entra explicita, como nos do catalogo; o preco nao e conhecido e fica em zero.
 */
export async function customOfferedProvider({ id, name, baseUrl, models }: CustomProviderDefinition): Promise<OfferedProvider> {
  const [{ ai }, { openAICompletionsApi }] = await Promise.all([loadPi(), import("@earendil-works/pi-ai/api/openai-completions.lazy")]);
  const chat = models.map(
    (model): Model<"openai-completions"> => ({
      id: model.id,
      name: model.name,
      api: "openai-completions",
      provider: id,
      baseUrl,
      reasoning: false,
      input: ["text"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: CONTEXT_WINDOW,
      maxTokens: MAX_TOKENS,
      compat: {
        supportsStore: false,
        supportsDeveloperRole: false,
        supportsReasoningEffort: false,
        supportsLongCacheRetention: false,
        maxTokensField: "max_tokens",
      },
    }),
  );
  const provider = ai.createProvider({ id, name, baseUrl, auth: { apiKey: ai.envApiKeyAuth(name, []) }, models: chat, api: openAICompletionsApi() });
  return { provider: provider as OfferedProvider["provider"], models: chat as Model<Api>[] };
}
