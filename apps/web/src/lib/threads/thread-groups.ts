import type { ProjectDto, SetThreadSituationInput, ThreadDto, ThreadSituation } from "@repo/contracts";
import { isActiveAgentRun, isOpenAgentRun } from "@repo/contracts";
import { type FacetDef, type FacetSelection, facetSelectionCount, filterByFacets } from "@/lib/filters/facets";

/**
 * Como a tela de Execucoes reparte as threads (ADR 0045, emenda das quatro situacoes). Toda thread tem uma situacao, que a
 * pessoa decide (ou o servidor, para a tarefa agendada em pe). A ordem dos grupos e a da tela: o que espera a pessoa primeiro.
 */
export type ThreadGroupId = ThreadSituation;

export const THREAD_GROUPS: readonly ThreadGroupId[] = ["awaiting_review", "reserved", "routines", "finished"];

export const THREAD_GROUP_TITLES: Record<ThreadGroupId, string> = {
  awaiting_review: "Aguardando revisão",
  reserved: "Reservadas",
  routines: "Rotinas",
  finished: "Finalizadas",
};

/** A situacao que a pessoa escolhe (a de Rotinas e do servidor). */
export type ThreadChoice = SetThreadSituationInput["situation"];

/** As tres situacoes que a pessoa escolhe, na ordem do menu do detalhe; o nome e o do grupo da lista. */
export const THREAD_CHOICES: readonly { situation: ThreadChoice; label: string }[] = [
  { situation: "awaiting_review", label: THREAD_GROUP_TITLES.awaiting_review },
  { situation: "reserved", label: THREAD_GROUP_TITLES.reserved },
  { situation: "finished", label: THREAD_GROUP_TITLES.finished },
];

/** O aviso quando o servidor recusa a escolha da situacao (a thread, ou a execucao pelo detalhe dela): as telas a desfazem e mostram este texto. */
export const SITUATION_FAILURE = "Não foi possível guardar a situação. Tente de novo.";

/** A thread de uma tarefa agendada em pe (a rotina, ou a de uma vez que ainda nao disparou): nao troca de situacao nem desliza. */
export const isScheduledThread = (thread: Pick<ThreadDto, "schedule">): boolean => thread.schedule !== null;

/** O que o gesto faz: Finalizar, Reservar ou voltar a Aguardando revisao (o nome da parada e o destino). */
export type SwipeKind = "finish" | "reserve" | "review";

export interface SwipeAction {
  kind: SwipeKind;
  /** Para onde a thread vai. */
  situation: ThreadChoice;
  label: string;
}

const SWIPE_ACTIONS: Record<SwipeKind, SwipeAction> = {
  finish: { kind: "finish", situation: "finished", label: "Finalizar" },
  reserve: { kind: "reserve", situation: "reserved", label: "Reservar" },
  review: { kind: "review", situation: "awaiting_review", label: "Aguardando revisão" },
};

/**
 * O que o gesto faz na linha (spec das threads minimalistas): para a direita, Finalizar (em Finalizadas, volta a Aguardando
 * revisao); para a esquerda, Reservar (em Reservadas, volta a Aguardando revisao). A rotina e a agendada de uma vez nao deslizam.
 */
export function swipeTarget(thread: Pick<ThreadDto, "situation" | "schedule">, side: "left" | "right"): SwipeAction | null {
  if (isScheduledThread(thread)) return null;
  if (side === "right") return SWIPE_ACTIONS[thread.situation === "finished" ? "review" : "finish"];
  return SWIPE_ACTIONS[thread.situation === "reserved" ? "review" : "reserve"];
}

/** O grupo da thread: a situacao dela. */
export const groupOf = (thread: Pick<ThreadDto, "situation">): ThreadGroupId => thread.situation;

export function groupThreads(threads: readonly ThreadDto[]): Record<ThreadGroupId, ThreadDto[]> {
  const groups: Record<ThreadGroupId, ThreadDto[]> = { awaiting_review: [], reserved: [], routines: [], finished: [] };
  for (const thread of threads) groups[groupOf(thread)].push(thread);
  return groups;
}

export interface ThreadFilter {
  query: string;
  /** As fichas da gaveta de filtros (`lib/filters/facets.ts`): so a faceta Projeto, por id. Sem escolha, todos os projetos. */
  selection: FacetSelection;
}

export const NO_THREAD_FILTER: ThreadFilter = { query: "", selection: {} };

export const isFilteringThreads = (filter: ThreadFilter): boolean => filter.query.trim() !== "" || facetSelectionCount(filter.selection) > 0;

/** As facetas da gaveta de filtros da lista de threads: o Projeto, uma ficha por projeto (o nome vem da lista de projetos). */
export function threadFacetDefs(projects: readonly ProjectDto[]): FacetDef<ThreadDto>[] {
  const names = new Map(projects.map((project) => [project.id, project.name]));
  return [{ id: "project", label: "Projeto", valuesOf: (thread) => [thread.projectId], labelOf: (value) => names.get(value) ?? value }];
}

/** A busca olha o titulo e o nome do projeto; as fichas de projeto somam entre si e estreitam junto com a busca. */
export function filterThreads(threads: readonly ThreadDto[], filter: ThreadFilter, projects: readonly ProjectDto[]): ThreadDto[] {
  const query = filter.query.trim().toLowerCase();
  const names = new Map(projects.map((project) => [project.id, project.name]));
  const narrowed = filterByFacets(threads, threadFacetDefs(projects), filter.selection);
  if (!query) return narrowed;
  return narrowed.filter((thread) => `${thread.title ?? ""} ${names.get(thread.projectId) ?? ""}`.toLowerCase().includes(query));
}

/** A thread anda: a ultima execucao espera na fila ou roda. So ela precisa de releitura automatica (nada muda sozinho em Aguardando resposta). */
export const isThreadRunning = (thread: Pick<ThreadDto, "status">): boolean => thread.status !== null && isOpenAgentRun(thread.status);

/** O predicado de **thread ativa** da faixa Em andamento (ADR 0046): na fila, rodando ou aguardando resposta. */
export const isThreadActive = (thread: Pick<ThreadDto, "status">): boolean => thread.status !== null && isActiveAgentRun(thread.status);

/** As threads da faixa Em andamento, na ordem da lista: as de qualquer tipo cuja ultima execucao esta na fila, roda ou aguarda resposta. */
export const activeThreads = <T extends Pick<ThreadDto, "status">>(threads: readonly T[]): T[] => threads.filter(isThreadActive);

/** A thread parou numa pergunta do agente: o balao da linha vira "Responder". */
export const awaitsReply = (thread: Pick<ThreadDto, "status">): boolean => thread.status === "awaiting_user";

/** O titulo que a lista mostra: o da thread, ou um nome pelo tipo quando ninguem o deu. */
export function threadTitle(thread: Pick<ThreadDto, "title" | "kind">): string {
  if (thread.title?.trim()) return thread.title.trim();
  return thread.kind === "routine" ? "Rotina sem nome" : thread.kind === "chat" ? "Conversa sem título" : "Execução sem pedido";
}

export const runCountLabel = (count: number): string => (count === 0 ? "sem execuções" : count === 1 ? "1 execução" : `${count} execuções`);
