import { isOpenAgentStatus, SCHEDULED_RUN_MAX_ATTEMPTS, type AgentTaskStatus, type TaskCardDto } from "@repo/contracts";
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

/** A execução ainda não terminou: a mesma regra da API para recusar um segundo disparo. */
export function isOpenRun(status: AgentTaskStatus): boolean {
  return isOpenAgentStatus(status);
}
