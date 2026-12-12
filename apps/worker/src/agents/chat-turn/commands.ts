/**
 * Os prefixos que o texto de um turno pode trazer. O cliente (web e Android) resolve os comandos de modo (`/hermes`,
 * `/modelo`, `/claude`...) antes de enviar e escolhe a rota do turno (`steps` ou `model`); o servidor so entende:
 *
 *  - `fallback: <pedido>`: o usuario escolheu o agente geral, sem a roteadora (ADR 0018);
 *  - `/app <pedido>` (ou `/assistente`): o comando de voltar ao assistente da agenda que o cliente nao tirou do texto.
 */

/** O pedido sem o prefixo `fallback:`, ou `null` quando o texto nao e esse comando (inclusive o prefixo sozinho). */
export function parseFallbackCommand(text: string): string | null {
  const request = /^\s*fallback\s*:([\s\S]*)$/i.exec(text)?.[1]?.trim();
  return request ? request : null;
}

const LEAVE_PREFIX = /^\/(?:app|assistente)\s+(?=\S)/i;

/** O que o usuario pediu, sem prefixo nenhum: e o texto que a roteadora le e o agente recebe. */
export function promptOf(text: string): string {
  const request = parseFallbackCommand(text) ?? text.trim();
  return request.replace(LEAVE_PREFIX, "");
}
