/**
 * O que o agente de uma conversa precisa saber que a pessoa nao escreve: o id dela, para as ferramentas que agem
 * sobre a propria conversa (pô-la num projeto e mandá-la para revisao, ambos a pedido). Vai junto da mensagem, nunca
 * no texto da pessoa.
 */
export function conversationNote(conversationId: string): string {
  return `Esta conversa tem o id ${conversationId}. Se a pessoa pedir para pôr esta conversa num projeto, chame a ferramenta set_conversation_project com este id e o nome que ela disse, e responda qual projeto ficou (ou que não achou e quais existem). Se a pessoa pedir para mandar esta conversa para revisão, chame a ferramenta send_conversation_to_review com este id e responda que a conversa está para revisão.`;
}
