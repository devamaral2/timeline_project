import { IN_PROGRESS_AGENT_STATUSES, isExecutionRun, isInProgressAgentStatus } from "@repo/contracts";
import { isConversation } from "./conversation-cards";
import type { AgentTaskStatus, ProjectDto, RequestDto, TaskCardDto, TaskStatus } from "@repo/contracts";

/**
 * O que a gaveta de execução lê: as execuções de agente em andamento, da mais recente para a mais antiga, e quantas
 * linhas cada altura da gaveta deixa à mostra. Duas fontes: a lista de tarefas acompanhadas (deploy, conteúdo guardado
 * e o restante) e a lista de pedidos (`GET /api/requests`), de onde vêm as conversas. Funções puras.
 */

/** O filtro de status da consulta: os status em andamento, vindos do grupo dos contratos. */
export const EXECUTION_STATUS_FILTER: TaskStatus[] = [...IN_PROGRESS_AGENT_STATUSES];

/** As alturas da gaveta: uma linha (padrão), três linhas ou todas. */
export type ExecutionDrawerMode = "one" | "three" | "all";
export const DEFAULT_EXECUTION_MODE: ExecutionDrawerMode = "one";

/** Quantas execuções a altura de três mostra. */
export const EXECUTION_PEEK = 3;

/** Da menor para a maior: a gaveta cresce quando a nova altura tem posto maior. */
const RANK: Record<ExecutionDrawerMode, number> = { one: 1, three: 2, all: 3 };

export function isExecutionMode(value: unknown): value is ExecutionDrawerMode {
  return value === "one" || value === "three" || value === "all";
}

/** A gaveta cresce ao ir de `from` para `to`? */
export function drawerGrows(from: ExecutionDrawerMode, to: ExecutionDrawerMode): boolean {
  return RANK[to] > RANK[from];
}

/** Uma linha da gaveta: o que há de comum entre o cartão de uma tarefa e uma conversa. */
export interface ExecutionRun {
  id: string;
  name: string;
  status: AgentTaskStatus;
  project: ProjectDto;
  /** Quando começou; sem início a linha vai para o fim. */
  startedAt?: string;
  /** Aonde a linha leva: a conversa (`/conversas/<id>`) ou o detalhe da tarefa (`/tarefas/<id>`). */
  target: "conversation" | "task";
}

const startOf = (run: ExecutionRun) => (run.startedAt ? Date.parse(run.startedAt) : Number.NEGATIVE_INFINITY);

/** A conversa é do pedido, não do cartão: o cartão `chat` (a conversa que ainda é tarefa) chega pela lista de pedidos. */
const fromTask = (card: TaskCardDto): ExecutionRun => ({
  id: card.id,
  name: card.name,
  status: card.status as AgentTaskStatus,
  project: card.project,
  startedAt: card.startedAt,
  target: "task",
});

const fromConversation = (request: RequestDto): ExecutionRun => ({
  id: request.id,
  name: request.title,
  status: request.status,
  project: request.project,
  startedAt: request.createdAt,
  target: "conversation",
});

/** A conversa (do `agents.db` ou a local) com turno em andamento. A que espera a pessoa (`waiting`) não é trabalho. */
const isOpenConversation = (request: RequestDto) => isConversation(request) && isInProgressAgentStatus(request.status);

/**
 * As execuções que a gaveta mostra, da que começou há menos tempo para a que começou há mais; sem início, vai para o fim e
 * o desempate é o id. De `cards` (tarefas acompanhadas) entra a tarefa de agente em andamento que não é passo, execução
 * agendada nem conversa; de `requests` (a lista de pedidos), a conversa com turno em andamento, que abre em
 * `/conversas/<id>`. Um id nas duas fontes vira uma linha só, a da conversa.
 */
export function executionRunsOf(cards: readonly TaskCardDto[], requests: readonly RequestDto[] = []): ExecutionRun[] {
  const conversations = requests.filter(isOpenConversation).map(fromConversation);
  const taken = new Set(conversations.map((run) => run.id));
  const tasks = cards.filter((card) => card.kind !== "chat" && isExecutionRun(card)).map(fromTask).filter((run) => !taken.has(run.id));
  return [...conversations, ...tasks].sort((a, b) => startOf(b) - startOf(a) || b.id.localeCompare(a.id));
}

/** Quantas linhas a altura deixa à mostra. */
export function shownRowCount(mode: ExecutionDrawerMode, total: number): number {
  if (mode === "one") return Math.min(total, 1);
  if (mode === "three") return Math.min(total, EXECUTION_PEEK);
  return total;
}
