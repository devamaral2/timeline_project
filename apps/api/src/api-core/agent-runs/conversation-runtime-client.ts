/** O que a API muda numa conversa (`agent_conversations`): o projeto e as chaves de primeiro nivel dos metadados. */
export interface ConversationUpdate {
  /** `null` volta a conversa ao projeto pessoal. */
  projectId?: string | null;
  /** Mescla as chaves de primeiro nivel (um valor `null` fica gravado como `null`: quem le o ignora). */
  meta?: Record<string, unknown>;
}

/**
 * A parte do runtime dos agentes que muda conversas (S22a, spec #346): o projeto e a escolha de revisao do chat. A leitura
 * das conversas e das execucoes e a do modelo de leitura dos pedidos (`compat`). Fica ao lado de `AgentRuntimeClient`, e o
 * mesmo `AgentsStoreRuntimeClient` implementa os dois. Toda operacao e do usuario: a conversa de outro nao existe.
 */
export interface ConversationRuntimeClient {
  /** `false`: a conversa nao existe (ou e de outro usuario). */
  updateConversation(userId: string, conversationId: string, update: ConversationUpdate): Promise<boolean>;
}

/** O que a API usa quando nao abriu o `agents.db`: nenhuma conversa do `agents.db` existe, entao nada a muda. */
export const noConversationRuntimeClient: ConversationRuntimeClient = {
  updateConversation: async () => false,
};
