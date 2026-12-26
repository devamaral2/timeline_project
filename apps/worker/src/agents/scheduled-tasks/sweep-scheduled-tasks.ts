import type { AgentRun, AgentSchedule, AgentsStore, UsageReservation } from "@repo/agents/store";
import { SCHEDULED_RUN_MAX_ATTEMPTS } from "@repo/contracts";
import type { LogSink } from "@repo/runtime";
import type { AdvanceSchedule } from "./advance";

/** Quanto uma execucao que falhou espera antes de ser tentada de novo, contado do fim dela (ADR 0036). */
export const RETRY_DELAY_MS = 5 * 60_000;

/** Quantas tarefas um claim pega por vez; enquanto vier um lote cheio, o varredor pede o seguinte. */
const CLAIM_BATCH = 10;
const SETTLE_BATCH = 50;
const PAGE = 500;

export interface SweepScheduledTasksOptions {
  store: AgentsStore;
  logger: LogSink;
  /** O proximo instante de cada tarefa pega (`createAdvance`, do `@repo/timeline`). */
  advance: AdvanceSchedule;
  /** Quem paga o disparo de cada pessoa (spec #436): o registro de uso nasce com a execucao. */
  usageFor?: ((userId: string) => Promise<UsageReservation>) | undefined;
  /** O relogio do claim e das esperas; os testes o controlam. */
  clock?: () => Date;
}

/** Qual tentativa a execucao e, do payload que o claim gravou. */
function attemptOf(run: AgentRun): number {
  const attempt = (run.payload as { attempt?: unknown } | null)?.attempt;
  return typeof attempt === "number" && Number.isInteger(attempt) && attempt >= 1 ? attempt : 1;
}

function acted({ type, payload }: { type: string; payload: unknown }): boolean {
  if (type === "entity.touched") return true;
  const write = payload as { outcome?: unknown; authorizedBy?: unknown };
  return type === "external.write" && write.authorizedBy === "rule" && write.outcome === "sent";
}

/**
 * A execucao registrou criacao ou alteracao (`entity.touched`) ou mandou por regra uma escrita a um servico de fora
 * (`external.write`, ADR 0095): pode ter agido, e repetir faria de novo o que ja foi feito (ADR 0036). O que a execucao so leu
 * nao conta, nem a escrita que virou pedido, ainda que a pessoa ja a tenha aprovado: o pedido vale para a nova tentativa. As
 * escritas levam a chave de idempotencia da execucao: por isso a execucao nova de uma nova tentativa nao as reaproveita.
 */
async function mayHaveActed(store: AgentsStore, runId: string): Promise<boolean> {
  for (let afterSeq = 0; ; ) {
    const page = await store.log.read(runId, { afterSeq, limit: PAGE });
    if (page.some(acted)) return true;
    if (page.length < PAGE) return false;
    afterSeq = page[page.length - 1]?.seq ?? afterSeq;
  }
}

/**
 * Decide a nova tentativa de uma execucao que falhou, `undefined` quando nao ha. So falha tem (a cancelada pela pessoa e a
 * que deu certo nem chegam aqui), com tentativa sobrando, e quando repetir e seguro: a execucao nao pode ter agido, nao pode ter
 * sido marcada sem volta (`meta.noRetry`, o handler a marca quando repetir nao muda nada) e o agendamento nao pode ter mudado
 * depois que ela comecou (`meta.noRetryRunId` do agendamento, que a edicao grava: a instrucao de agora rodaria fora do
 * horario novo). No uso gratis (spec #436), so ha nova tentativa quando a vaga voltou: um disparo nunca gasta duas.
 */
async function retryFor(store: AgentsStore, schedule: AgentSchedule, run: AgentRun): Promise<{ at: Date; attempt: number } | undefined> {
  const attempt = attemptOf(run);
  if (attempt >= SCHEDULED_RUN_MAX_ATTEMPTS) return undefined;
  // A que aguarda ativacao nao ganha nova tentativa (ADR 0081).
  if (!schedule.enabled || run.meta.noRetry === true || schedule.meta.noRetryRunId === run.id) return undefined;
  if (await mayHaveActed(store, run.id)) return undefined;
  const usage = await store.usage.get(run.id);
  if (usage?.credential === "free" && !usage.refundedAt) return undefined;
  return { at: new Date((run.finishedAt ?? new Date()).getTime() + RETRY_DELAY_MS), attempt: attempt + 1 };
}

/**
 * Uma varredura das tarefas agendadas (ADR 0036, agora sobre o `agents.db`): primeiro assenta o fim das execucoes que
 * falharam (arma a nova tentativa, uma vez por execucao), depois pega o que venceu. O claim cria a execucao, liga a tarefa a
 * ela e avanca o proximo instante numa transacao so (`store.schedules.claimDue`), entao os horarios perdidos viram uma
 * execucao, ha no maximo uma aberta por tarefa e duas varreduras nao duplicam nada. Nao ha dono de ferramenta MCP a conferir:
 * a execucao roda na conta de quem e a tarefa.
 */
export class SweepScheduledTasksUseCase {
  private readonly clock: () => Date;

  constructor(private readonly options: SweepScheduledTasksOptions) {
    this.clock = options.clock ?? (() => new Date());
  }

  async execute(): Promise<void> {
    await this.settleEnded();
    await this.claimDue();
  }

  /** A que falha ao assentar e avisada e nao segura as outras nem o claim: a varredura seguinte repete (`settle` e idempotente). */
  private async settleEnded(): Promise<void> {
    const { store, logger } = this.options;
    for (const { schedule, run } of await store.schedules.unsettled(SETTLE_BATCH)) {
      try {
        const retry = await retryFor(store, schedule, run);
        await store.schedules.settle(schedule.agentId, run.id, retry ?? null);
      } catch (error) {
        logger.warn(`Scheduled task ${schedule.agentId} could not settle its run ${run.id}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  private async claimDue(): Promise<void> {
    const { store, advance } = this.options;
    const now = this.clock();
    for (;;) {
      const claimed = await store.schedules.claimDue({ advance, now, limit: CLAIM_BATCH, usageFor: this.options.usageFor });
      if (claimed.length < CLAIM_BATCH) return;
    }
  }
}

