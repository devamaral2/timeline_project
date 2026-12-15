import type { TaskArtifactDto, TaskDto, TaskPriority, TaskRecurrenceDto, HumanTaskStatus } from "@repo/contracts";
import { dayKeyOf, formatTime, shortDate, weekday, zonedDayStart } from "@repo/timeline";
import type { EditTaskInput } from "@/lib/api/tasks";
import { recurrenceRuleLabel } from "@/lib/tasks/card-text";

/**
 * O que a leitura da tarefa de pessoa mostra e o que a troca de status e de
 * prioridade manda à API. Funções puras: a tela passa o `now` e os testes
 * fixam o relógio.
 */

/** A ordem dos status no seletor: Em aberto, Reservada, Feito, Cancelada (e, por último, Sem status). */
const HUMAN_STATUS_ORDER: readonly HumanTaskStatus[] = ["todo", "reserved", "done", "cancel"];

/** Os quatro status de pessoa que o seletor oferece. */
export function humanStatusOptions(_task?: Pick<TaskDto, "longRunning">): HumanTaskStatus[] {
  return [...HUMAN_STATUS_ORDER];
}

/** O "Sem status" como opção de uma lista de escolha (o valor da opção é texto, e o status é `null`). */
export const NO_STATUS_CHOICE = "none";
export type StatusChoice = HumanTaskStatus | typeof NO_STATUS_CHOICE;

/**
 * As escolhas da lista de status: Em aberto, Reservada, Feito e Cancelada e, por último, Sem status. O domínio recusa
 * a tarefa de referência (sem status) que não tem `startedAt`, e a tarefa longa sempre tem status: "Sem status" só
 * aparece para a tarefa comum com data de início (toda reservada, que nunca tem data, fica de fora).
 */
export function statusChoiceOptions(task: Pick<TaskDto, "longRunning" | "startedAt">): StatusChoice[] {
  return task.longRunning || !task.startedAt ? humanStatusOptions(task) : [...HUMAN_STATUS_ORDER, NO_STATUS_CHOICE];
}

export const statusOfChoice = (choice: StatusChoice): HumanTaskStatus | null => (choice === NO_STATUS_CHOICE ? null : choice);
export const choiceOfStatus = (status: HumanTaskStatus | null | undefined): StatusChoice => status ?? NO_STATUS_CHOICE;

/**
 * O `PATCH` que troca o status. Reservar não manda data nenhuma: quem apaga as datas e os lembretes é o domínio
 * (ADR 0047). Concluir envia `finishedAt` com o instante
 * atual, e tirar de `done` envia `finishedAt` nulo: a API não grava a conclusão
 * sozinha (ver api-rotas). A revisão é a que a tela leu.
 */
export function statusPatch(task: Pick<TaskDto, "revision" | "status">, status: HumanTaskStatus | null, now: Date): EditTaskInput {
  const patch: EditTaskInput = { expectedRevision: task.revision, status };
  if (status === "done") patch.finishedAt = now.toISOString();
  else if (task.status === "done") patch.finishedAt = null;
  return patch;
}

export function priorityPatch(task: Pick<TaskDto, "revision">, priority: TaskPriority): EditTaskInput {
  return { expectedRevision: task.revision, priority };
}

const MINUTES_PER_DAY = 1440;

/** O lembrete em cartão pequeno: "30 min", "1 dia", "2 dias". Dia exato sai em dias. */
export function reminderLabel(minutes: number): string {
  if (minutes % MINUTES_PER_DAY === 0) {
    const days = minutes / MINUTES_PER_DAY;
    return `${days} ${days === 1 ? "dia" : "dias"}`;
  }
  return `${minutes} min`;
}

/**
 * Um instante no fuso da timeline: "Sáb, 14 nov · 18:30". Meia-noite local é
 * o dia sem hora, e sai só "Sáb, 14 nov".
 */
export function momentLabel(instant: string): string {
  const dayKey = dayKeyOf(instant);
  const day = `${weekday(dayKey).slice(0, 3)}, ${shortDate(dayKey).toLowerCase()}`;
  return isDayStart(instant) ? day : `${day} · ${formatTime(instant)}`;
}

/** A regra da série e, embaixo, desde quando vale, se tem fim e se a ocorrência ainda a segue. */
export function recurrenceLines(recurrence: TaskRecurrenceDto): { rule: string; detail: string } {
  const since = shortDate(recurrence.rule.startsOn).toLowerCase();
  const end = recurrence.rule.endsOn ? `até ${shortDate(recurrence.rule.endsOn).toLowerCase()}` : "sem fim";
  const follows = recurrence.detached ? "esta ocorrência não segue a série" : "esta ocorrência segue a série";
  return { rule: recurrenceRuleLabel(recurrence.rule), detail: `desde ${since} · ${end} · ${follows}` };
}

/**
 * O total de calorias da refeição: a soma de `totals.totalCaloriesKcal` dos alimentos ligados à tarefa, cópias
 * incluídas. O que não é alimento não entra; sem alimento, zero.
 */
export function mealCaloriesKcal(links: readonly TaskArtifactDto[]): number {
  return links.reduce((sum, link) => (link.artifact.type === "food" ? sum + link.artifact.data.totals.totalCaloriesKcal : sum), 0);
}

function isDayStart(instant: string): boolean {
  return new Date(instant).getTime() === zonedDayStart(dayKeyOf(instant)).getTime();
}
