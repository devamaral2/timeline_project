import type { AgentsStore, UsageReservation } from "@repo/agents/store";
import { LifecycleSweeper, type LogSink } from "@repo/runtime";
import type { WorkerFeature } from "../../runtime/worker-runtime";
import { createAdvance } from "./advance";
import { SweepScheduledTasksUseCase } from "./sweep-scheduled-tasks";

/** De quanto em quanto tempo o worker confere as tarefas vencidas; o combinado e ao menos uma vez por minuto (ADR 0036). */
export const SCHEDULED_SWEEP_INTERVAL_MS = 30_000;

export interface ScheduledTasksFeatureOptions {
  /** O `agents.db`, aberto ja migrado pelo processo. */
  store: AgentsStore;
  logger: LogSink;
  /** De quanto em quanto tempo varre. Sem valor, 30 segundos. */
  sweepMs?: number;
  /** O relogio do claim: os testes o controlam. */
  clock?: () => Date;
  /** Quem paga o disparo de cada pessoa (spec #436). */
  usageFor: (userId: string) => Promise<UsageReservation>;
}

/**
 * As tarefas agendadas no contexto `agents` (ADR 0036): a varredura periodica que cria a execucao do que venceu e arma a nova
 * tentativa do que falhou, com o handler `scheduled-run` registrado ao lado do laco dos jobs. A varredura inicia trabalho de
 * IA, por isso mora aqui e nao no contexto `domain`. Varre ja ao subir (`onStart`): o que venceu com o worker parado roda uma
 * vez assim que ele volta, e uma varredura que falha so e avisada, a seguinte repete.
 */
export function createScheduledTasksFeature(options: ScheduledTasksFeatureOptions): WorkerFeature & { readonly intervalMs: number } {
  const intervalMs = options.sweepMs ?? SCHEDULED_SWEEP_INTERVAL_MS;
  const sweeper = new LifecycleSweeper(
    new SweepScheduledTasksUseCase({ store: options.store, logger: options.logger, advance: createAdvance(options.logger), clock: options.clock, usageFor: options.usageFor }),
    options.logger,
    intervalMs,
    "Scheduled task",
    { onStart: true },
  );
  return {
    name: "scheduled-tasks",
    intervalMs,
    start: () => sweeper.start(),
    stop: () => sweeper.stop(),
  };
}
