import type { ResolvedChoice } from "./builtin-model";
import { thinkingLevelFor } from "./model-catalog";
import { loadPi } from "./pi";

/**
 * O modelo chamado no esforco que o usuario escolheu (ADR 0019): o esforco do seletor vira o nivel de raciocinio do pi
 * efetivo neste modelo (`thinkingLevelFor`: o pedido, ou o maior abaixo dele que o modelo aceita); um modelo sem
 * raciocinio, ou o nivel "none", nao manda nada. O `Agent` do pi liga o raciocinio por estado proprio, que a montagem
 * nao expoe; entao o nivel entra aqui, em cada chamada que o `streamFn` faz. O worker o usa.
 */
export async function streamAtEffort(resolved: ResolvedChoice): Promise<ResolvedChoice["streamFn"]> {
  const { ai } = await loadPi();
  const level = thinkingLevelFor(resolved.effort, ai.getSupportedThinkingLevels(resolved.model));
  if (level === "off") return resolved.streamFn;
  const reasoning = level as NonNullable<Parameters<ResolvedChoice["streamFn"]>[2]>["reasoning"];
  return (model, context, options) => resolved.streamFn(model, context, { ...options, reasoning });
}
