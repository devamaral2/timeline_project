import type { TaskActor, TaskCardDto, TaskStatus } from "@repo/contracts";
import { formatTime, longDate, taskDayKeysOf, weekday } from "@repo/timeline";
import { cardDurationLabel } from "@/lib/tasks/card-text";
import type { ExampleTask } from "./agenda-examples";

/** Tarefas de agente que a grade nunca mostra (ADR 0021, 0031 e 0035); a lista de pedidos mostra as duas de conteúdo guardado. */
const OFF_AGENDA_KINDS: readonly TaskCardDto["kind"][] = ["step", "save_content", "save_content_with_transcription", "deploy", "cron", "cron_run"];

/** Um cartão que tem horário e entra na grade: tarefa longa e os tipos fora da agenda ficam de fora mesmo quando a resposta os traz. */
export type AgendaCard = TaskCardDto & { startedAt: string };

export function isAgendaCard(card: TaskCardDto): card is AgendaCard {
  return card.startedAt !== undefined && !card.longRunning && !OFF_AGENDA_KINDS.includes(card.kind);
}

/**
 * Converte o cartão do contrato para o modelo que a grade usa para ordenar o
 * dia e calcular o tempo livre. A grade fecha no fim planejado
 * (`estimatedFinishAt`): a conclusão real (`finishedAt`) não move a agenda. O
 * cartão vai junto, e é ele que a linha única desenha.
 */
export function agendaTaskFromCard(card: AgendaCard): ExampleTask {
  const started = new Date(card.startedAt).getTime();
  const planned = card.estimatedFinishAt ? new Date(card.estimatedFinishAt).getTime() : started;
  const minutes = Math.max(0, Math.round((planned - started) / 60_000));

  return {
    id: card.id,
    name: card.name,
    type: card.kind,
    time: card.estimatedFinishAt ? `${formatTime(card.startedAt)} — ${formatTime(card.estimatedFinishAt)}` : formatTime(card.startedAt),
    minutes,
    duration: cardDurationLabel(card) ?? "",
    startedAt: card.startedAt,
    finishedAt: card.estimatedFinishAt,
    tags: card.tags,
    card,
  };
}

/** Agrupa e ordena os cartões por horário; a tarefa que atravessa a meia-noite aparece no dia em que começou e no dia em que termina. */
export function agendaTasksByDay(cards: readonly TaskCardDto[]): Record<string, ExampleTask[]> {
  const byDay: Record<string, ExampleTask[]> = {};
  const seen = new Set<string>();
  for (const card of cards) {
    if (seen.has(card.id) || !isAgendaCard(card)) continue;
    seen.add(card.id);
    const agendaTask = agendaTaskFromCard(card);
    for (const dayKey of taskDayKeysOf(card.startedAt, card.estimatedFinishAt)) {
      const dayTasks = byDay[dayKey] ?? [];
      dayTasks.push(agendaTask);
      byDay[dayKey] = dayTasks;
    }
  }
  for (const dayTasks of Object.values(byDay)) {
    dayTasks.sort((left, right) => Date.parse(left.startedAt ?? "") - Date.parse(right.startedAt ?? "") || (left.id ?? "").localeCompare(right.id ?? ""));
  }
  return byDay;
}

/** Onde a linha está no relógio: já passou (horário e título apagam), está correndo ou ainda vem. */
export type AgendaRowPosition = "past" | "running" | "upcoming";

/** A posição de um cartão da API no relógio, a mesma regra da prévia: sem início conta agora; sem fim, o fim é o início. */
export function agendaCardPosition(card: TaskCardDto, now: number): AgendaRowPosition {
  const started = card.startedAt ? Date.parse(card.startedAt) : now;
  const finished = card.estimatedFinishAt ? Date.parse(card.estimatedFinishAt) : started;
  return finished <= now ? "past" : started <= now ? "running" : "upcoming";
}

/** O topo da Agenda: o dia escolhido como "Quarta-feira, 2 de dezembro", sem o ano. */
export function agendaHeading(dayKey: string): string {
  return `${weekday(dayKey)}, ${longDate(dayKey).replace(/ de \d{4}$/, "")}`;
}

/** O status que a linha mostra: a tarefa de agente sem status da API aparece "na fila"; a de pessoa fica como veio. */
export function agendaRowStatus(actor: TaskActor, status: TaskStatus | null | undefined): TaskStatus | null {
  return actor === "agent" ? (status ?? "queued") : (status ?? null);
}
