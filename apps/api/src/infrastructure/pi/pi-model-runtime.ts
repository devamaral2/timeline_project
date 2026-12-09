import type { ModelSelection } from "@repo/contracts";
import { loadPiSdk, type PiModel, type PiModelRuntime, type PiSdk } from "./pi-sdk";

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
 * O modelo do catalogo do pi; um id que o catalogo ainda nao conhece (um modelo novo, o do e2e) usa o formato de um
 * modelo do mesmo provedor. No OpenRouter esse formato e o de chat completions, o de quase todo o catalogo.
 */
export function resolveModel(runtime: PiModelRuntime, selection: Pick<ModelSelection, "provider" | "model">): PiModel | undefined {
  const known = runtime.getModel(selection.provider, selection.model);
  if (known) return known;
  const models = runtime.getModels(selection.provider);
  const template = models.find((model) => model.api === "openai-completions") ?? models[0];
  return template ? ({ ...template, id: selection.model, name: selection.model } as PiModel) : undefined;
}
