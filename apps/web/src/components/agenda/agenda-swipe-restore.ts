import type { TaskCardDto } from "@repo/contracts";
import type { ExampleTask } from "./agenda-examples";

/** O lugar de uma linha da tarefa na agenda, para ela voltar a ele se o gesto que a tirou não gravar. */
export type AgendaPlace = { dayKey: string; index: number; task: ExampleTask };

/** Onde a tarefa está na agenda: o dia, a posição e a linha. */
export function placesOf(byDay: Record<string, ExampleTask[]>, cardId: string): AgendaPlace[] {
  return Object.entries(byDay).flatMap(([dayKey, tasks]) => tasks.flatMap((task, index) => (task.card?.id === cardId ? [{ dayKey, index, task }] : [])));
}

/**
 * A tarefa volta ao que era antes do gesto: o cartão de antes onde ela ainda é o do gesto (mesma revisão), e de volta ao lugar
 * nos dias de onde saiu. Uma releitura que já trouxe uma revisão mais nova fica: ela é a verdade.
 */
export function putBack(byDay: Record<string, ExampleTask[]>, before: TaskCardDto, removed: readonly AgendaPlace[]): Record<string, ExampleTask[]> {
  const next: Record<string, ExampleTask[]> = {};
  for (const [dayKey, tasks] of Object.entries(byDay)) next[dayKey] = tasks.map((task) => (task.card?.id === before.id && task.card.revision === before.revision ? { ...task, card: before } : task));
  for (const place of removed) {
    const tasks = next[place.dayKey];
    if (!tasks || tasks.some((task) => task.card?.id === before.id)) continue;
    next[place.dayKey] = [...tasks.slice(0, place.index), { ...place.task, card: before }, ...tasks.slice(place.index)];
  }
  return next;
}
