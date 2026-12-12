import type { RequestDto, TaskCardDto } from "@repo/contracts";
import { plainText } from "./agenda-search";

/**
 * As conversas na lista de Tarefas (S22e e S29a, spec 346; a regra do Android é `ConversationCards.kt`). Depois do corte as
 * conversas do `agents.db` já não são tarefa e não saem de `GET /api/tasks/tracked`: a lista as lê de `GET /api/requests`
 * e as desenha como a linha de agente de sempre (tipo `chat`). A gaveta de execução usa a mesma janela e o mesmo critério
 * de "é conversa". Funções puras.
 */

/** O teto da lista de pedidos da API (de 1 a 50): as conversas fora dos 50 pedidos mais novos não vêm. */
export const CONVERSATION_REQUEST_LIMIT = 50;

/** O pedido é uma conversa (`chat`, do `agents.db` ou a local)? A lista de pedidos traz também os pedidos avulsos. */
export const isConversation = (request: RequestDto): boolean => request.kind === "chat";

/** A conversa da lista de pedidos como o cartão de agente da lista de Tarefas; o id é o da conversa. */
export function conversationCardOf(request: RequestDto): TaskCardDto {
  return {
    id: request.id,
    actor: "agent",
    kind: "chat",
    status: request.status,
    priority: "medium",
    name: request.title,
    description: "",
    project: request.project,
    ...(request.situation ? { situation: request.situation } : {}),
    startedAt: request.createdAt,
    longRunning: false,
    notifyOffsetsMinutes: [],
    tags: [],
    artifactTypes: [],
    revision: 0,
    createdAt: request.createdAt,
    updatedAt: request.updatedAt,
    ...(request.model ? { model: request.model } : {}),
    ...(request.route === "hermes" ? { hermes: true as const } : {}),
    ...(request.route === "local" ? { local: true as const } : {}),
  };
}

/** A lista de Tarefas: os cartões e quais deles são conversa do pedido (abrem em `/conversas/<id>`). */
export interface TaskListWithConversations {
  cards: TaskCardDto[];
  conversationIds: ReadonlySet<string>;
}

/**
 * Junta as tarefas de pessoa e as conversas dos `requests` (só as `chat`, e só as de título que casa com a `query`, porque a
 * lista de pedidos não tem busca). A tarefa de agente que sobrou no app.db não entra: o cartão `chat` antigo, fora da
 * janela dos 50 pedidos mais novos, deixa a lista (abre ainda pelo endereço da tarefa). As conversas vêm antes: são o que
 * a pessoa mexeu por último.
 */
export function withConversations(tracked: readonly TaskCardDto[], requests: readonly RequestDto[], query: string): TaskListWithConversations {
  const text = plainText(query);
  const shown = requests.filter(isConversation).filter((request) => plainText(request.title).includes(text));
  return {
    cards: [...shown.map(conversationCardOf), ...tracked.filter((card) => card.actor !== "agent")],
    conversationIds: new Set(shown.map((request) => request.id)),
  };
}
