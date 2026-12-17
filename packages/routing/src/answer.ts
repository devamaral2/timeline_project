import { ROUTING_CONFIG } from "./config";

export interface RoutingAnswer {
  choice: "yes" | "no";
  /** `2p - 1` da probabilidade da escolha: 0 num palpite, 1 na certeza. */
  confidence: number;
  probability: number;
}

/** Mesmo criterio do JEV: a confianca e a probabilidade da escolha acima da certeza minima, estritamente. */
export function isAccepted(answer: RoutingAnswer): boolean {
  return answer.confidence > ROUTING_CONFIG.minCertainty && answer.probability > ROUTING_CONFIG.minCertainty;
}
