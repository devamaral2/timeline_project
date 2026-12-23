import { isOpenRequestStatus, type ModelSelection, type RequestStatus, type Schedule, type ScheduledTaskStatus, type TaskCardDto, type TaskSituation } from "@repo/contracts";

/**
 * Os status que a linha de agente da lista mostra: os de um pedido (`RequestStatus`, a conversa) e os da tarefa agendada
 * (`ScheduledTaskStatus`, que acrescenta `preparing`). O trabalho de agente nao e tarefa de `app.db` (ADR 0038): estes
 * tipos so existem na tela.
 */
export type AgentStatus = RequestStatus | ScheduledTaskStatus;

/** Os tipos de linha de agente que a lista de Tarefas desenha: a conversa e a tarefa agendada. */
export type AgentKind = "chat" | "cron";

/**
 * A linha de agente da lista de Tarefas: a conversa (de `GET /api/requests`) ou a tarefa agendada. Tem o desenho do cartao
 * de tarefa, mas nao e um `TaskCardDto`: o fio de `/api/tasks` so traz tarefas de pessoa.
 */
export interface AgentCard extends Omit<TaskCardDto, "actor" | "kind" | "status"> {
  actor: "agent";
  kind: AgentKind;
  status: AgentStatus;
  /** So na conversa que terminou: o que a pessoa decidiu dela. */
  situation?: TaskSituation;
  /** A escolha de provedor, modelo e esforco do pedido; a lista so desenha o simbolo do provedor. */
  model?: ModelSelection;
  /** So na conversa com o Claude Code da maquina da pessoa (rota `local`). */
  local?: true;
  /** So na tarefa agendada: o agendamento, para a lista escrever a regra. */
  schedule?: Schedule;
}

/** O que as linhas das listas desenham: a tarefa de pessoa ou a linha de agente. */
export type ListCard = TaskCardDto | AgentCard;

/**
 * A linha ainda nao terminou: nunca rodou (`preparing`), esta na fila, executando ou esperando a pessoa. A agendada que
 * aguarda ativacao nao anda: nao entra.
 */
export function isOpenAgentStatus(status: AgentStatus): boolean {
  return status === "preparing" || (status !== "awaiting_activation" && isOpenRequestStatus(status));
}

export const isAgentCard = (card: ListCard): card is AgentCard => card.actor === "agent";
