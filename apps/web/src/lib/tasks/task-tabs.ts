import type { TaskCardDto } from "@repo/contracts";

/**
 * As abas da lista de tarefas (ADR 0047, spec "Deslizar com paradas"): uma por status, na ordem da tela, cada uma uma lista
 * simples. Funções puras, sem rede. A tarefa sem status (de referência) não tem aba: ela só aparece na agenda.
 */

export type TaskTabKey = "open" | "reserved" | "done" | "cancel";

export interface TaskTab {
  key: TaskTabKey;
  /** O nome da aba. */
  name: string;
}

export const TASK_TABS: readonly TaskTab[] = [
  { key: "open", name: "Em aberto" },
  { key: "reserved", name: "Reservadas" },
  { key: "done", name: "Feitas" },
  { key: "cancel", name: "Canceladas" },
];

/** A aba onde a tarefa mora: o status dela. A tarefa sem status não mora em nenhuma. */
export function tabOf(card: Pick<TaskCardDto, "status">): TaskTabKey | null {
  switch (card.status) {
    case undefined:
      return null;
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
 * A ordem de cada aba: Em aberto por data (as atrasadas primeiro porque vêm antes, as sem data no fim); Reservadas, Feitas e
 * Canceladas pela última alteração, a mais recente em cima.
 */
const ORDER: Record<TaskTabKey, (left: TaskCardDto, right: TaskCardDto) => number> = {
  open: byDateAscending,
  reserved: byUpdateDescending,
  done: byUpdateDescending,
  cancel: byUpdateDescending,
};

/** As linhas de cada aba, já na ordem dela; a tarefa sem status fica de fora. Quem tira as subtarefas antes é `nestSubtasks`. */
export function tabsOf(cards: readonly TaskCardDto[]): Record<TaskTabKey, TaskCardDto[]> {
  const tabs: Record<TaskTabKey, TaskCardDto[]> = { open: [], reserved: [], done: [], cancel: [] };
  for (const card of cards) {
    const key = tabOf(card);
    if (key) tabs[key].push(card);
  }
  for (const tab of TASK_TABS) tabs[tab.key].sort(ORDER[tab.key]);
  return tabs;
}
