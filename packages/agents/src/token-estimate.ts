/** A estimativa de 4 caracteres por token: conservadora (superestima). A compactacao da execucao e o historico da conversa usam esta. */
export const CHARS_PER_TOKEN = 4;

/** Os tokens estimados de `chars` caracteres. */
export function estimateTokensOfChars(chars: number): number {
  return Math.ceil(chars / CHARS_PER_TOKEN);
}

/** Os tokens estimados de um texto. */
export function estimateTextTokens(text: string): number {
  return estimateTokensOfChars(text.length);
}
