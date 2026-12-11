import type { ModelSelection } from "@repo/contracts";
import { loadPiSdk, type PiModel, type PiModelRuntime, type PiSdk } from "./pi-sdk";

/**
 * Teto de saida de toda chamada ao modelo (agentes e chamadas estruturadas). O catalogo do pi da a alguns modelos um
 * maximo quase do tamanho do contexto (~1M no Gemini), e o pi o manda como `max_tokens`; o OpenRouter recusa com 402 o
 * pedido que o saldo de creditos nao cobriria nesse pior caso, mesmo quando a resposta e curta.
 */
export const MAX_OUTPUT_TOKENS = 16_000;

export interface PiModelsDeps {
  loadSdk?: () => Promise<PiSdk>;
  /** Registra provedores a mais no runtime de modelos antes do primeiro uso: e por onde os testes entram. */
  configureRuntime?: (runtime: PiModelRuntime, sdk: PiSdk) => void | Promise<void>;
}

/**
 * O runtime de modelos do pi (o catalogo e a camada de provedores do `pi-ai`) de quem conversa com o modelo: os agentes
 * de perfil (`PiAgentExecutor`) e as chamadas estruturadas de uma resposta so (`PiStructuredCompletionGateway`), cada um
 * com o seu, criado uma vez. Uma falha de carga nao fica guardada: o proximo uso tenta de novo.
 */
export class PiModels {
  private runtime: Promise<{ sdk: PiSdk; runtime: PiModelRuntime }> | undefined;

  constructor(private readonly deps: PiModelsDeps = {}) {}

  get(): Promise<{ sdk: PiSdk; runtime: PiModelRuntime }> {
    this.runtime ??= (async () => {
      const sdk = await (this.deps.loadSdk ?? loadPiSdk)();
      const runtime = await sdk.ModelRuntime.create({
        credentials: new sdk.ai.InMemoryCredentialStore(), modelsPath: null, refreshOnCreate: false,
      } as never);
      await this.deps.configureRuntime?.(runtime, sdk);
      return { sdk, runtime };
    })().catch((error: unknown) => {
      this.runtime = undefined;
      throw error;
    });
    return this.runtime;
  }
}

/**
 * O id do provedor no pi. No contrato ele e o nosso (`opencode_go`, snake_case como o `claude_code`); o pi chama o
 * OpenCode Go de `opencode-go`. E o unico lugar da traducao: quem fala com o runtime do pi (catalogo, chave de execucao)
 * passa por aqui, e o resto do sistema so conhece o id do contrato.
 */
export function piProviderOf(provider: ModelSelection["provider"]): string {
  return provider === "opencode_go" ? "opencode-go" : provider;
}

/**
 * O modelo do catalogo do pi; um id que o catalogo ainda nao conhece (um modelo novo, o do e2e) usa o formato de um
 * modelo do mesmo provedor. No OpenRouter esse formato e o de chat completions, o de quase todo o catalogo.
 */
export function resolveModel(runtime: PiModelRuntime, selection: Pick<ModelSelection, "provider" | "model">): PiModel | undefined {
  const provider = piProviderOf(selection.provider);
  const known = runtime.getModel(provider, selection.model);
  if (known) return capped(known);
  const models = runtime.getModels(provider);
  const template = models.find((model) => model.api === "openai-completions") ?? models[0];
  return template ? capped({ ...template, id: selection.model, name: selection.model } as PiModel) : undefined;
}

/** O modelo com o maximo de saida no teto (`MAX_OUTPUT_TOKENS`): e dele que o pi tira o `max_tokens` do pedido. */
function capped(model: PiModel): PiModel {
  return model.maxTokens > 0 && model.maxTokens <= MAX_OUTPUT_TOKENS ? model : { ...model, maxTokens: MAX_OUTPUT_TOKENS };
}
