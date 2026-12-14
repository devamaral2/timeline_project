import type { TaskCardDto } from "@repo/contracts";

/**
 * As abas da lista de tarefas (ADR 0047): uma por status, na ordem da tela, cada uma uma lista simples. Funções puras,
 * sem rede. A tarefa sem status (de referência) é a última aba, "Sem status".
 */

export type TaskTabKey = "open" | "reserved" | "done" | "cancel" | "reference";

export interface TaskTab {
  key: TaskTabKey;
  /** O nome na fileira de abas. */
  name: string;
}

export const TASK_TABS: readonly TaskTab[] = [
  { key: "open", name: "Em aberto" },
  { key: "reserved", name: "Reservadas" },
  { key: "done", name: "Feitas" },
  { key: "cancel", name: "Canceladas" },
  { key: "reference", name: "Sem status" },
];

/** A aba onde a tarefa mora: o status dela. */
export function tabOf(card: Pick<TaskCardDto, "status">): TaskTabKey {
  switch (card.status) {
    case undefined:
      return "reference";
    case "todo":
      return "open";
    case "reserved":
      return "reserved";
    case "done":
      return "done";
    case "cancel":
      return "cancel";
  }
}

const NO_DATE = Number.POSITIVE_INFINITY;

/** O instante que situa a tarefa na lista por data: o início ou, na tarefa longa, o prazo. Sem data, o fim da fila. */
function dateOf(card: TaskCardDto): number {
  const instant = card.longRunning ? card.estimatedFinishAt : card.startedAt;
  return instant ? Date.parse(instant) : NO_DATE;
}

const byDateAscending = (left: TaskCardDto, right: TaskCardDto) => {
  const a = dateOf(left);
  const b = dateOf(right);
  // `Infinity - Infinity` é NaN: duas sem data empatam, e a ordem recebida (estável) decide.
  return a === b ? 0 : a < b ? -1 : 1;
};
const byUpdateDescending = (left: TaskCardDto, right: TaskCardDto) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt);

/**
 * A ordem de cada aba: Em aberto e Sem status por data (as atrasadas primeiro porque vêm antes, as sem data no fim);
 * Reservadas, Feitas e Canceladas pela última alteração, a mais recente em cima.
 */
const ORDER: Record<TaskTabKey, (left: TaskCardDto, right: TaskCardDto) => number> = {
  open: byDateAscending,
  reference: byDateAscending,
  reserved: byUpdateDescending,
  done: byUpdateDescending,
  cancel: byUpdateDescending,
};

/** As linhas de cada aba, já na ordem dela. Quem tira as subtarefas antes é `nestSubtasks`. */
export function tabsOf(cards: readonly TaskCardDto[]): Record<TaskTabKey, TaskCardDto[]> {
  const tabs: Record<TaskTabKey, TaskCardDto[]> = { open: [], reserved: [], done: [], cancel: [], reference: [] };
  for (const card of cards) tabs[tabOf(card)].push(card);
  for (const tab of TASK_TABS) tabs[tab.key].sort(ORDER[tab.key]);
  return tabs;
}
