import type { ProjectDto, SetThreadSituationInput, ThreadDto, ThreadKind, ThreadSituation } from "@repo/contracts";
import { isActiveAgentRun, isOpenAgentRun } from "@repo/contracts";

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

/** O valor do seletor da situacao (o mesmo do status da tarefa): as tres de `THREAD_CHOICES` e "none", a thread sem marcacao. */
export type SituationChoice = Exclude<ThreadSituation, "routines"> | "none";

/** A situacao que o seletor mostra: a rotina em Rotinas (o padrao dela) e a thread sem situacao valem "none". */
export const situationChoiceOf = (situation: ThreadSituation | null): SituationChoice =>
  situation === null || situation === "routines" ? "none" : situation;

/** O que se grava na escolha: "none" limpa (`null`; o servidor devolve a rotina a Rotinas). */
export const situationFromChoice = (choice: SituationChoice): SetThreadSituationInput["situation"] => (choice === "none" ? null : choice);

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

export const groupOf =(thread: Pick<ThreadDto, "situation">): ThreadGroupId => thread.situation ?? "recent";

export function groupThreads(threads: readonly ThreadDto[]): Record<ThreadGroupId, ThreadDto[]> {
  const groups: Record<ThreadGroupId, ThreadDto[]> = { awaiting_review: [], routines: [], reserved: [], finished: [], recent: [] };
  for (const thread of threads) groups[groupOf(thread)].push(thread);
  return groups;
}

export interface ThreadFilter {
  query: string;
  /** O id do projeto, ou vazio para todos. */
  projectId: string;
}

export const NO_THREAD_FILTER: ThreadFilter = { query: "", projectId: "" };

export const isFilteringThreads = (filter: ThreadFilter): boolean => filter.query.trim() !== "" || filter.projectId !== "";

/** A busca olha o titulo e o nome do projeto; o projeto estreita. */
export function filterThreads(threads: readonly ThreadDto[], filter: ThreadFilter, projects: readonly ProjectDto[]): ThreadDto[] {
  const query = filter.query.trim().toLowerCase();
  const names = new Map(projects.map((project) => [project.id, project.name]));
  return threads.filter((thread) => {
    if (filter.projectId && thread.projectId !== filter.projectId) return false;
    if (query && !`${thread.title ?? ""} ${names.get(thread.projectId) ?? ""}`.toLowerCase().includes(query)) return false;
    return true;
  });
}

/** A thread anda: a ultima execucao espera na fila ou roda. So ela precisa de releitura automatica (nada muda sozinho em Aguardando resposta). */
export const isThreadRunning = (thread: Pick<ThreadDto, "status">): boolean => thread.status !== null && isOpenAgentRun(thread.status);

/** O predicado de **thread ativa** da faixa Em andamento (ADR 0046): na fila, rodando ou aguardando resposta. */
export const isThreadActive = (thread: Pick<ThreadDto, "status">): boolean => thread.status !== null && isActiveAgentRun(thread.status);

/** A frase de cima da lista: o filtro conta o que achou; sem filtro diz o que espera a pessoa. */
export function threadsSummary(input: { filtering: boolean; shown: number; awaiting: number; reserved: number }): string {
  if (input.filtering) return `${input.shown} ${input.shown === 1 ? "thread" : "threads"} no filtro`;
  if (input.awaiting === 0 && input.reserved === 0) return "Nada aguardando revisão";
  return [input.awaiting ? `${input.awaiting} aguardando revisão` : "", input.reserved ? `${input.reserved} reservada${input.reserved === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ");
}

/** O titulo que a lista mostra: o da thread, ou um nome pelo tipo quando ninguem o deu. */
export function threadTitle(thread: Pick<ThreadDto, "title" | "kind">): string {
  if (thread.title?.trim()) return thread.title.trim();
  return thread.kind === "routine" ? "Rotina sem nome" : thread.kind === "chat" ? "Conversa sem título" : "Execução sem pedido";
}

export const runCountLabel = (count: number): string => (count === 0 ? "sem execuções" : count === 1 ? "1 execução" : `${count} execuções`);
