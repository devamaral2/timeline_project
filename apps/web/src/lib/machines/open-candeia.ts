/**
 * O botão "Abrir o Candeia" (ADR 0101): o navegador não abre um programa sozinho, mas a pessoa clica num link `candeia://` e o
 * sistema abre o app. O link só traz a janela para a frente: o app não lê nada dele. Sem React nem CSS.
 */
export const OPEN_CANDEIA_HREF = "candeia://open";

export const OPEN_CANDEIA_TEXTS = {
  open: "Abrir o Candeia",
  waiting: "Esperando o Candeia abrir…",
  failed: "O Candeia não respondeu. Veja se ele está instalado neste computador e com a mesma conta.",
} as const;

/** De quanto em quanto a lista de computadores é relida depois do clique, e quantas vezes. */
export const OPEN_CANDEIA_POLL_MS = 2_000;
export const OPEN_CANDEIA_TRIES = 15;

/** O app só existe para Linux de mesa: no celular, no Windows e no Mac o link não abriria nada. */
export function canOpenCandeia(userAgent: string): boolean {
  return /\bLinux\b/.test(userAgent) && !/Android|CrOS|Tizen|Web0S|SMART-TV/i.test(userAgent);
}
