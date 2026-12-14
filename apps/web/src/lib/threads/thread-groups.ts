import type { ProjectDto, SetThreadSituationInput, ThreadDto, ThreadKind, ThreadSituation } from "@repo/contracts";
import { isActiveAgentRun, isOpenAgentRun } from "@repo/contracts";
import { type FacetDef, type FacetSelection, facetSelectionCount, filterByFacets } from "@/lib/filters/facets";

/**
 * Como a tela de Execucoes reparte as threads (ADR 0045). Cada thread tem no maximo uma situacao, que a pessoa decide (ou o
 * servidor, para a rotina); a que nao tem cai em "Recentes". A ordem dos grupos e a da tela: o que espera a pessoa primeiro.
 */
export type ThreadGroupId = "awaiting_review" | "routines" | "reserved" | "finished" | "recent";

export const THREAD_GROUPS: readonly ThreadGroupId[] = ["awaiting_review", "routines", "reserved", "finished", "recent"];

export const THREAD_GROUP_TITLES: Record<ThreadGroupId, string> = {
  awaiting_review: "Aguardando revisão",
  routines: "Rotinas",
  reserved: "Reservados",
  finished: "Finalizadas",
  recent: "Recentes",
};

/** As tres situacoes que a pessoa escolhe: o nome na lista de escolha (`label`) e o nome no botao com a situacao que a thread tem (`done`). */
export const THREAD_CHOICES: readonly { situation: Exclude<ThreadSituation, "routines">; label: string; done: string }[] = [
  { situation: "awaiting_review", label: "Aguardar revisão", done: "Aguardando revisão" },
  { situation: "reserved", label: "Reservar", done: "Reservada" },
  { situation: "finished", label: "Finalizar", done: "Finalizada" },
];

/** O aviso quando o servidor recusa a escolha da situacao (a thread, ou a execucao pelo detalhe dela): as telas a desfazem e mostram este texto. */
export const SITUATION_FAILURE = "Não foi possível guardar a situação. Tente de novo.";

/** O valor do seletor da situacao (o mesmo do status da tarefa): as tres de `THREAD_CHOICES` e "none", a thread sem marcacao. */
export type SituationChoice = Exclude<ThreadSituation, "routines"> | "none";

/** A situacao que o seletor mostra: a rotina em Rotinas (o padrao dela) vale "none". */
export const situationChoiceOf = (situation: ThreadSituation | null): SituationChoice =>
  situation === null || situation === "routines" ? "none" : situation;

/**
 * O que se grava na escolha. A thread nao tem mais "sem situacao" (ADR 0045: toda thread tem uma e nasce em Aguardando revisao,
 * e `null` nao e mais aceito), entao "none" grava Aguardando revisao. Remanescente da tela antiga ("Sem marcacao"); a tela das
 * quatro situacoes o tira.
 */
export const situationFromChoice = (choice: SituationChoice): SetThreadSituationInput["situation"] => (choice === "none" ? "awaiting_review" : choice);

export interface SituationChoiceOption {
  value: SituationChoice;
  /** O nome na lista de escolha. */
  label: string;
  /** O nome no botao, com a situacao que a thread tem. */
  current: string;
}

/**
 * As escolhas da situacao, na ordem da lista: o seletor do detalhe e o da lista de threads usam esta. A que limpa se chama
 * "Sem marcação", e "Padrão (Rotinas)" na rotina, que volta ao padrao.
 */
export function situationChoices(kind: ThreadKind): SituationChoiceOption[] {
  const none = kind === "routine" ? "Padrão (Rotinas)" : "Sem marcação";
  return [...THREAD_CHOICES.map(({ situation, label, done }) => ({ value: situation, label, current: done })), { value: "none", label: none, current: none }];
}

/** A situacao que a linha mostra na hora, antes de o servidor responder: a que a pessoa escolheu. */
export const shownSituation = (_kind: ThreadKind, situation: SetThreadSituationInput["situation"]): ThreadSituation => situation;

/** O grupo da thread: a situacao dela. "recent" ficou sem uso (toda thread tem situacao) e sai com a tela das quatro situacoes. */
export const groupOf = (thread: Pick<ThreadDto, "situation">): ThreadGroupId => thread.situation;

export function groupThreads(threads: readonly ThreadDto[]): Record<ThreadGroupId, ThreadDto[]> {
  const groups: Record<ThreadGroupId, ThreadDto[]> = { awaiting_review: [], routines: [], reserved: [], finished: [], recent: [] };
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
