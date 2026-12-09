import type { ModelEffort } from "@repo/contracts";

/**
 * Os parametros da Anthropic que o gateway estruturado ainda usa. O cliente do modo modelo saiu (o turno e do agente
 * geral do pi, ADR 0038); este arquivo some junto do gateway estruturado.
 */

/** Na recusa por politica, a API refaz a chamada noutro modelo dentro da mesma chamada. */
export const FALLBACK_BETA = "server-side-fallback-2026-07-01";

/** Os niveis do seletor na escala da Anthropic: Maximo e o `max` da API. */
export const EFFORTS: Record<ModelEffort, "low" | "medium" | "high" | "max"> = { low: "low", medium: "medium", high: "high", max: "max" };

/** O Haiku nao tem fallback do servidor: com ele, a recusa volta como veio. */
export function hasServerFallback(model: string): boolean {
  return !model.startsWith("claude-haiku");
}
