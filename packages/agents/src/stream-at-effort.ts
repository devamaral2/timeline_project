import type { ResolvedChoice } from "./builtin-model";
import { thinkingLevelFor } from "./model-catalog";
import { loadPi } from "./pi";

/**
 * O modelo chamado no esforco que o usuario escolheu (ADR 0019): o esforco do seletor vira o nivel de raciocinio do pi
 * (`thinkingLevelFor`: o maximo e `xhigh` no OpenRouter), limitado ao que o modelo aceita (`clampThinkingLevel`); um modelo
 * sem raciocinio, ou o nivel `off`, nao manda nada. O `Agent` do pi liga o raciocinio por estado proprio, que a montagem
 * nao expoe; entao o nivel entra aqui, em cada chamada que o `streamFn` faz. O worker e o servico do agente o usam.
 */
export async function streamAtEffort(resolved: ResolvedChoice): Promise<ResolvedChoice["streamFn"]> {
  const { ai } = await loadPi();
  const level = ai.clampThinkingLevel(resolved.model, thinkingLevelFor(resolved.effort, resolved.model.provider));
  if (level === "off") return resolved.streamFn;
  const reasoning = level as NonNullable<Parameters<ResolvedChoice["streamFn"]>[2]>["reasoning"];
  return (model, context, options) => resolved.streamFn(model, context, { ...options, reasoning });
}
