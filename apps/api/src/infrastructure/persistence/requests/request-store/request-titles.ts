import { chatTitleOf } from "../../../../domain";

const TITLE_CHARS = 80;

/** O nome do pedido: o inicio do que o usuario pediu, numa linha. E o que a agenda e a lista de tarefas mostram. */
export function requestTitleOf(text: string): string {
  const line = text.trim().replace(/\s+/g, " ");
  return line.length <= TITLE_CHARS ? line : `${line.slice(0, TITLE_CHARS - 1)}…`;
}

/**
 * O nome provisorio da conversa (tarefa `chat`): o titulo por codigo da primeira mensagem (`chatTitleOf`) e, se a
 * mensagem era so saudacao ou comando e nao sobrou nada, o comeco dela como nos outros pedidos.
 */
export function chatRequestTitleOf(text: string): string {
  return chatTitleOf(text) || requestTitleOf(text);
}
