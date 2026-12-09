import OpenAI from "openai";
import type { ModelEffort } from "@repo/contracts";

/**
 * Os parametros da OpenAI que o gateway estruturado ainda usa. O cliente do modo modelo saiu (o turno e do agente geral
 * do pi, ADR 0038); este arquivo some junto do gateway estruturado.
 */

/** Os niveis do seletor na escala da OpenAI: Maximo e o `max` dos modelos GPT-6. */
export const EFFORTS: Record<ModelEffort, "low" | "medium" | "high" | "max"> = { low: "low", medium: "medium", high: "high", max: "max" };

/** 400 por causa do resumo do raciocinio (organizacao nao verificada, ou modelo que nao resume). */
export function isSummaryRefusal(error: unknown): boolean {
  if (!(error instanceof OpenAI.APIError) || error.status !== 400) return false;
  const message = error.message.toLowerCase();
  return message.includes("summary") || message.includes("verif");
}
