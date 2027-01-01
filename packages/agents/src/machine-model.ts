/**
 * O modelo de um computador da pessoa como um modelo do pi (ADR 0107): o `llama-server` fala o formato de chat da OpenAI, entao o pi o
 * chama como a qualquer outro, e so o `fetch` muda. Quem da o `fetch` e o worker, que leva o pedido ate o computador.
 */
import type { ResolvedModel } from "./builtin-model";
import { type Api, loadPi, type Model, type StreamFn } from "./pi";
import { NO_AMBIENT_AUTH } from "./provider-key-check";

export interface MachineModelOptions {
  /** O id do provedor (`machine-<id do computador>`) e o nome do computador. */
  provider: string;
  providerName: string;
  model: { id: string; name: string };
  contextWindow: number;
  maxTokens: number;
  fetch: typeof globalThis.fetch;
}

/** So para o pi montar o endereco: o `fetch` nunca se conecta nele. */
const NOWHERE = "http://machine.invalid/v1";

/** O `llama-server` com o molde do proprio modelo: nada do que so a OpenAI entende, e o raciocinio ligado pelo molde. */
const COMPAT = {
  supportsStore: false,
  supportsDeveloperRole: false,
  supportsReasoningEffort: false,
  supportsLongCacheRetention: false,
  maxTokensField: "max_tokens",
  thinkingFormat: "qwen-chat-template",
} as const;

export async function resolveMachineModel(options: MachineModelOptions): Promise<ResolvedModel> {
  const [pi, streams] = await Promise.all([loadPi(), import("@earendil-works/pi-ai/api/openai-completions.lazy")]);
  const model = {
    id: options.model.id,
    name: options.model.name,
    api: "openai-completions",
    provider: options.provider,
    baseUrl: NOWHERE,
    reasoning: true,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: options.contextWindow,
    maxTokens: options.maxTokens,
    compat: COMPAT,
  } as Model<Api>;
  const provider = pi.ai.createProvider({
    id: options.provider,
    name: options.providerName,
    baseUrl: NOWHERE,
    // O computador nao tem chave: quem confere a pessoa e a fila, que so o app dela le.
    auth: { apiKey: { name: options.providerName, resolve: async () => ({ auth: { apiKey: "none" } }) } },
    models: [model],
    api: streams.openAICompletionsApi(),
  });
  const models = pi.ai.createModels({ authContext: NO_AMBIENT_AUTH });
  models.setProvider(provider);
  const streamFn: StreamFn = (wanted, context, streamOptions) =>
    models.streamSimple(wanted as Model<Api>, context, { ...streamOptions, apiKey: "none", fetch: options.fetch, maxRetries: 0 });
  return { model, streamFn };
}
