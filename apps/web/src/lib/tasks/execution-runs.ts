import { isInProgressRequestStatus } from "@repo/contracts";
import { isConversation } from "./conversation-cards";
import type { ProjectDto, RequestDto, RequestStatus } from "@repo/contracts";

/**
 * O que a gaveta de execução lê: as conversas com turno em andamento, da mais recente para a mais antiga, e quantas linhas
 * cada altura da gaveta deixa à mostra. Uma só fonte: a lista de pedidos (`GET /api/requests`). Depois do corte (S22b) a
 * lista de tarefas acompanhadas não traz mais trabalho de agente em andamento. Funções puras.
 */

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

/** Uma linha da gaveta: a conversa com turno em andamento. */
export interface ExecutionRun {
  id: string;
  name: string;
  status: RequestStatus;
  project: ProjectDto;
  /** Quando começou. */
  startedAt: string;
}

const startOf = (run: ExecutionRun) => Date.parse(run.startedAt);

const fromConversation = (request: RequestDto): ExecutionRun => ({
  id: request.id,
  name: request.title,
  status: request.status,
  project: request.project,
  startedAt: request.createdAt,
});

/** A conversa (do `agents.db` ou a local) com turno em andamento. A que espera a pessoa (`waiting`) não é trabalho. */
const isOpenConversation = (request: RequestDto) => isConversation(request) && isInProgressRequestStatus(request.status);

/**
 * As conversas que a gaveta mostra, da que começou há menos tempo para a que começou há mais; o desempate é o id. Tocar numa
 * linha abre a conversa no chat. O pedido avulso, a execução agendada e a conversa terminada ou à espera da pessoa ficam de fora.
 */
export function executionRunsOf(requests: readonly RequestDto[]): ExecutionRun[] {
  return requests.filter(isOpenConversation).map(fromConversation).sort((a, b) => startOf(b) - startOf(a) || b.id.localeCompare(a.id));
}

/** Quantas linhas a altura deixa à mostra. */
export function shownRowCount(mode: ExecutionDrawerMode, total: number): number {
  if (mode === "one") return Math.min(total, 1);
  if (mode === "three") return Math.min(total, EXECUTION_PEEK);
  return total;
}
