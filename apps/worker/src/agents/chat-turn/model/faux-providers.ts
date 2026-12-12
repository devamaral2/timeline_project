import { loadPi, type ResolvedModel } from "@repo/agents";
import type { ModelProvider } from "../destination";

/**
 * SO PARA TESTES: o provedor roteirizado do pi (`fauxProvider`) com o id de um provedor do seletor (`anthropic`, `openai`,
 * `openrouter`). O modelo traz o id do provedor e aceita raciocinio, entao o que o turno pede e grava (esforco, `usage`,
 * `answered.by`) sai como em producao, sem rede.
 */
export async function createFauxProvider(provider: ModelProvider, options: { tokensPerSecond?: number; /** O modelo aceita os niveis `xhigh` e `max` (o padrao); sem eles o pi limita o esforco ao `high`. */ topLevels?: boolean } = {}) {
  const { ai } = await loadPi();
  const faux = ai.fauxProvider({
    provider,
    api: `faux-${provider}`,
    tokensPerSecond: options.tokensPerSecond,
    models: [{ id: "faux-model", reasoning: true }],
  });
  const models = ai.createModels();
  models.setProvider(faux.provider);
  const model = faux.getModel();
  if (options.topLevels !== false) (model as { thinkingLevelMap?: unknown }).thinkingLevelMap = { xhigh: "xhigh", max: "max" };
  const resolved: ResolvedModel = { model, streamFn: models.streamSimple.bind(models) };
  return { ai, faux, resolved, resolveModel: async (): Promise<ResolvedModel> => resolved };
}
