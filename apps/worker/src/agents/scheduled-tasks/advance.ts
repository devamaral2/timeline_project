import type { AgentSchedule } from "@repo/agents/store";
import { scheduleSchema } from "@repo/contracts/schemas";
import type { LogSink } from "@repo/runtime";
import { nextRuns } from "@repo/timeline";

/** O que o claim chama para cada tarefa pega: o proximo instante depois de `now`, ou nulo quando nao ha mais vez nenhuma. */
export type AdvanceSchedule = (schedule: AgentSchedule, now: Date) => Date | null;

/**
 * O `advance` do `claimDue`: a regra de horarios e do `@repo/timeline` (fuso e horario de verao incluidos), a mesma que o web
 * usa para mostrar a proxima vez. Conta a partir de `now`, entao os horarios que passaram com o worker parado viram uma
 * execucao so (ADR 0036, ponto 4).
 *
 * Nunca lanca: o claim de varias tarefas e uma transacao, e um agendamento ilegivel (ou um fuso que o runtime nao conhece)
 * desfaria o das outras. Ele fica sem proximo instante, como o de uma unica vez que ja disparou, e e avisado.
 */
export function createAdvance(logger: LogSink): AdvanceSchedule {
  return (schedule, now) => {
    const parsed = scheduleSchema.safeParse(schedule.schedule);
    if (!parsed.success) {
      logger.warn(`Scheduled task ${schedule.agentId} has an unreadable schedule and will not run again: ${parsed.error.message}`);
      return null;
    }
    try {
      const [next] = nextRuns(parsed.data, now, 1);
      // A de uma unica vez que disparou acaba aqui, sem aviso; uma repeticao sem proxima vez e um agendamento que nao vale mais.
      if (!next && parsed.data.mode !== "once") logger.warn(`Scheduled task ${schedule.agentId} has no next time and will not run again`);
      return next ?? null;
    } catch (error) {
      logger.warn(`Scheduled task ${schedule.agentId} has no next time and will not run again: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  };
}
