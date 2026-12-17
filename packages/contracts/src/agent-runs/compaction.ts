/**
 * O texto da compactacao do contexto (`compaction`, item 6.3 do TDD de #390): "Contexto resumido (120 mil -> 24 mil tokens)".
 * A API o monta na entrada do rastro (os clientes de chat so mostram o rotulo pronto); o web o usa na aba "Processo" da
 * execucao, que le o log direto. Um so lugar para os dois escreverem o mesmo texto.
 */

/** Tokens como a tela os escreve: "850", "1,5 mil", "24 mil". */
export function formatTokenCount(tokens: number): string {
  if (tokens < 1000) return String(Math.round(tokens));
  const thousands = tokens / 1000;
  const text = thousands < 10 ? thousands.toFixed(1).replace(/\.0$/, "").replace(".", ",") : String(Math.round(thousands));
  return `${text} mil`;
}

/** "Contexto resumido (120 mil -> 24 mil tokens)". */
export function compactionLine(tokensBefore: number, tokensAfter: number): string {
  return `Contexto resumido (${formatTokenCount(tokensBefore)} → ${formatTokenCount(tokensAfter)} tokens)`;
}

/** Por que o contexto foi resumido: o limite da janela, o estouro do provedor ou o pedido da pessoa. */
export const COMPACTION_TRIGGER_LABELS = {
  auto: "Automático (80% da janela)",
  overflow: "Estouro do contexto no provedor",
  manual: "Pedido da pessoa (/compact)",
} as const;
