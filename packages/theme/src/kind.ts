/**
 * A cor de cada tipo de tarefa de agente, na notacao oklch do design system.
 *
 * O matiz e o unico que muda de um tipo para outro: a luminosidade e o croma
 * vem do tema (`--kind-lightness` / `--kind-chroma`, e `theme.kind`). Fica aqui,
 * no pacote compartilhado, porque o web pinta o CSS com esses numeros e o
 * Android copia os mesmos valores pela fixture gerada — se divergirem, a mesma
 * tarefa tem duas cores.
 *
 * Os tipos de pessoa (`common`, `meal`, `sleep`, `training`) nao entram: eles
 * continuam neutros, como as tags.
 */
export const AGENT_KIND_HUE = {
  request: 187.8,
  chat: 342,
  build_request: 212,
  review_request: 38,
  search_request: 252,
  inquiry_request: 152,
  save_content: 288,
  save_content_with_transcription: 14,
  cron: 232.5,
  step: 220,
} as const;

export type AgentKindHueName = keyof typeof AGENT_KIND_HUE;

/** O matiz do tipo de agente; um tipo que o app ainda nao conhece cai no verde-agua da marca. */
export function agentKindHue(kind: string): number {
  return (AGENT_KIND_HUE as Record<string, number>)[kind] ?? AGENT_KIND_HUE.request;
}
