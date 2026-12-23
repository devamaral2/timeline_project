/**
 * O maior texto de um pedido do chat, em caracteres (`length`): cabe uma tabela de 200 linhas colada. A API recusa acima
 * disto; web e Android cortam no campo e avisam; o Linux recusa no envio. A edicao por IA tem o proprio limite.
 */
export const CHAT_TEXT_MAX_LENGTH = 12_000;
