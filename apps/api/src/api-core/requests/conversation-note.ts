/**
 * O que o agente de uma conversa precisa saber que a pessoa nao escreve: o id dela, para as ferramentas que agem
 * sobre a propria conversa (pô-la num projeto e mandá-la para revisao, ambos a pedido), e com que ferramenta criar a
 * tarefa agendada. Vai junto da mensagem, nunca no texto da pessoa.
 */
export function conversationNote(conversationId: string): string {
  return `Esta conversa tem o id ${conversationId}. Se a pessoa pedir para pôr esta conversa num projeto, chame a ferramenta set_conversation_project com este id e o nome que ela disse, e responda qual projeto ficou (ou que não achou e quais existem). Se a pessoa pedir para mandar esta conversa para revisão, chame a ferramenta send_conversation_to_review com este id e responda que a conversa está para revisão. Se a pessoa pedir que você faça algo sozinho num horário ou numa rotina, use a ferramenta ${SCHEDULED_TASK_TOOL} (não o seu próprio agendador): sem o horário dito, pergunte antes, e depois diga a regra e a próxima execução.`;
}

/** A ferramenta do MCP que cria a tarefa agendada; uma execucao agendada nao a usa (ADR 0036). */
export const SCHEDULED_TASK_TOOL = "create_scheduled_task";

/** O que quem atende uma execucao agendada precisa saber: a instrucao e para agora, e uma rotina nao cria rotinas. */
export const SCHEDULED_RUN_NOTE =
  "Esta é a execução de uma tarefa agendada que a pessoa criou: faça agora o que a instrução pede. Não crie, altere nem exclua tarefas agendadas, e não agende nada para depois, nem no seu próprio agendador.";
