/**
 * Os prefixos que o texto de um turno pode trazer. O cliente (web e Android) resolve os comandos de modo
 * (`/modelo`, `/claude`...) antes de enviar e escolhe a rota do turno (`steps` ou `model`); o servidor so entende:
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

/** `/email <pedido>` (ou `/gmail`): liga o Gmail nesta conversa (ela guarda a escolha); sozinho, so liga. */
const EMAIL_PREFIX = /^\s*\/(?:email|gmail)(?:\s+|$)/i;

/** O que o turno diz quando a pessoa so ligou o Gmail, sem pedido. */
export const EMAIL_ONLY_PROMPT = "Liguei o acesso ao meu Gmail nesta conversa. Confirme em uma frase e pergunte o que eu quero fazer com ele.";

/** O texto traz o comando que liga o Gmail nesta conversa? Le depois do `fallback:`, como `promptOf`. */
export function hasEmailCommand(text: string): boolean {
  return EMAIL_PREFIX.test(parseFallbackCommand(text) ?? text);
}

/** O texto sem o comando `/email`; o comando sozinho vira o aviso de que o Gmail foi ligado. */
export function withoutEmailCommand(text: string): string {
  if (!EMAIL_PREFIX.test(text)) return text;
  return text.replace(EMAIL_PREFIX, "").trim() || EMAIL_ONLY_PROMPT;
}

/** O que o usuario pediu, sem prefixo nenhum: e o texto que a roteadora le e o agente recebe. */
export function promptOf(text: string): string {
  const request = withoutEmailCommand(parseFallbackCommand(text) ?? text.trim());
  return request.replace(LEAVE_PREFIX, "");
}

/** `/compact [instrucao]`: resume a conversa agora (item 6.2 do TDD do servico do agente). O texto depois do comando e o "foque em...". */
const COMPACT_COMMAND = /^\s*\/compact(?:\s+([\s\S]*))?$/i;

/** O comando `/compact` com a instrucao opcional do resumo, ou `null` quando o texto nao e esse comando. Le depois do `fallback:`. */
export function parseCompactCommand(text: string): { instructions: string | undefined } | null {
  const match = COMPACT_COMMAND.exec(parseFallbackCommand(text) ?? text);
  if (!match) return null;
  return { instructions: match[1]?.trim() || undefined };
}
