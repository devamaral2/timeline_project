import { SCHEDULED_RUN_MAX_ATTEMPTS, type AgentTaskStatus, type Schedule, type TaskCardDto } from "@repo/contracts";
import { sameSchedule } from "@repo/timeline";
import { agentStatusNames } from "@/components/tasks/agent-status-names";

/**
 * A tarefa agendada (`cron`) e as suas execuções (`cron_run`), que são subtarefas dela. Funções puras, sem rede. A regra
 * dos horários e o texto dela vêm de `@repo/timeline`, os mesmos do servidor.
 */

type ScheduledCard = Pick<TaskCardDto, "kind">;

/** A tarefa que guarda o agendamento. */
export function isScheduledTask(card: ScheduledCard): boolean {
  return card.kind === "cron";
}

/** Uma execução da tarefa agendada. */
export function isScheduledRun(card: ScheduledCard): boolean {
  return card.kind === "cron_run";
}

/**
 * De quanto em quanto tempo uma tela se relê enquanto só espera o horário de uma tarefa agendada: sem pressa, o bastante
 * para notar que uma execução começou.
 */
export const SCHEDULED_IDLE_POLL_MS = 30_000;

/** A agendada que espera o horário (nunca rodou, ou entre uma vez e outra): nada dela está em andamento. */
export function isAwaitingSchedule(card: Pick<TaskCardDto, "kind" | "status">): boolean {
  return isScheduledTask(card) && (card.status === "preparing" || card.status === "queued");
}

/** Os três estados da tarefa agendada, sobre os status de agente que o banco já aceita. */
export function scheduledTaskStatusName(status: AgentTaskStatus): string {
  if (status === "preparing") return "Aguardando execução";
  if (status === "queued" || status === "waiting") return "Aguardando próxima execução";
  if (status === "starting" || status === "running") return "Em execução";
  return agentStatusNames[status];
}

/** O nome do status de uma execução. Terminada, é "Concluída" ou o nome de agente ("Falhou"). */
export function scheduledRunStatusName(status: AgentTaskStatus): string {
  if (status === "preparing" || status === "queued") return "Aguardando execução";
  if (status === "starting" || status === "running") return "Em execução";
  if (status === "completed") return "Concluída";
  return agentStatusNames[status];
}

/** Qual tentativa uma execução é, entre as que ela pode ter. */
export function scheduledRunAttemptLabel(attempt: number): string {
  return `Tentativa ${attempt} de ${SCHEDULED_RUN_MAX_ATTEMPTS}`;
}

/** Quanto a execução durou: "42 s", "3 min". Sem o começo e o fim, nada. */
export function runDurationLabel(startedAt: string | undefined, finishedAt: string | undefined): string | null {
  if (!startedAt || !finishedAt) return null;
  const seconds = Math.round((Date.parse(finishedAt) - Date.parse(startedAt)) / 1000);
  return seconds < 60 ? `${seconds} s` : `${Math.round(seconds / 60)} min`;
}

/**
 * A troca de tipo ou de frequência. O número do campo que sai da tela volta ao padrão quando não é um que valha (vazio,
 * fração): a API o recusaria, e escondido não há como consertá-lo. O que vale fica como foi digitado.
 */
export function switchedSchedule(current: Schedule, patch: Pick<Schedule, "mode"> | Pick<Schedule, "frequency">): Partial<Schedule> {
  const next = { ...current, ...patch };
  const repeats = next.mode === "repeat";
  const fixes: Partial<Schedule> = {};
  if (!repeats && !(Number.isSafeInteger(next.interval) && next.interval >= 1)) fixes.interval = 1;
  if (!(repeats && next.frequency === "monthly") && !(Number.isInteger(next.monthDay) && next.monthDay >= 1 && next.monthDay <= 31)) {
    fixes.monthDay = Number(next.date.slice(8)) || 1;
  }
  return { ...patch, ...fixes };
}

/**
 * O agendamento gravado (`saved`) depois de uma mudança no editor. O que a pessoa mudou vale no fuso do aparelho dela
 * (`timeZone`); desfeita a mudança, volta a ser o gravado, no fuso em que foi salvo.
 */
export function editedSchedule(saved: Schedule, current: Schedule, patch: Partial<Schedule>, timeZone: string): Schedule {
  const next = { ...current, ...patch };
  return sameSchedule({ ...next, timeZone: saved.timeZone }, saved) ? saved : { ...next, timeZone };
}
