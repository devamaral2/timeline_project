import type { RequestDto } from "@repo/contracts";

/**
 * As conversas na gaveta de execução do shell (S22e e S29a, spec 346). As conversas do `agents.db` não são tarefa e não saem
 * de `GET /api/tasks/tracked`: a lista de Tarefas não as mostra (#354, critério 1), e a gaveta as lê de `GET /api/requests`
 * e desenha as que andam. Funções puras.
 */

/** O teto da lista de pedidos da API (de 1 a 50): as conversas fora dos 50 pedidos mais novos não vêm. */
export const CONVERSATION_REQUEST_LIMIT = 50;

/** O pedido é uma conversa (`chat`, do `agents.db` ou a local)? A lista de pedidos traz também os pedidos avulsos. */
export const isConversation = (request: RequestDto): boolean => request.kind === "chat";
