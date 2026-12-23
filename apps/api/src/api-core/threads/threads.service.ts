import type {
  Schedule,
  SetThreadSituationInput,
  TaskSituation,
  ThreadDetailDto,
  ThreadDto,
  ThreadPageDto,
  ThreadScheduleDetailDto,
  ThreadScheduleDto,
  ThreadSituation,
} from "@repo/contracts";
import { toAgentRunDto } from "../agent-runs/agent-run.dto";
import { ConflictError, NotFoundError } from "../../common/http-errors";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";
import type { ThreadListQuery, ThreadRecord, ThreadScheduleRecord, ThreadStore } from "./thread-store";

/** Quantas execucoes o detalhe da thread devolve (as mais recentes). */
export const THREAD_DETAIL_RUN_LIMIT = 200;

/**
 * A escolha antiga de revisao (`TaskSituation`) na situacao da thread (ADR 0045): Para revisar espera revisao, Guardada reserva e
 * Revisada, que era o padrao (nao pedir revisao), e Finalizadas: a thread nao tem mais "sem situacao".
 */
export function threadSituationOf(situation: TaskSituation): Exclude<ThreadSituation, "routines"> {
  return situation === "to_review" ? "awaiting_review" : situation === "bookmarked" ? "reserved" : "finished";
}

/** A situacao da thread na escolha antiga, para os clientes que ainda a leem: o que nao e revisao pendente nem reserva e Revisada. */
export function taskSituationOfThread(situation: ThreadSituation): TaskSituation {
  return situation === "awaiting_review" ? "to_review" : situation === "reserved" ? "bookmarked" : "reviewed";
}

function toScheduleDto(schedule: ThreadScheduleRecord): ThreadScheduleDto & { rule: Schedule } {
  const rule = schedule.rule as Schedule;
  return { mode: rule.mode, nextRunAt: schedule.nextRunAt?.toISOString() ?? null, awaitingActivation: schedule.awaitingActivation, rule };
}

/** O agendamento na lista: so o que diz o que a thread e (o modo) e quando dispara. */
function toListSchedule(schedule: ThreadScheduleRecord | null): ThreadScheduleDto | null {
  if (!schedule) return null;
  const { mode, nextRunAt, awaitingActivation } = toScheduleDto(schedule);
  return { mode, nextRunAt, awaitingActivation };
}

/** O agendamento no detalhe: a regra, a instrucao e o agente, para a tela da rotina. */
function toDetailSchedule(schedule: ThreadScheduleRecord | null): ThreadScheduleDetailDto | null {
  if (!schedule) return null;
  return { ...toScheduleDto(schedule), description: schedule.instruction, agentName: schedule.agentName };
}

export function toThreadDto(thread: ThreadRecord, projectId: string): ThreadDto {
  const { lastRun } = thread;
  return {
    id: thread.id,
    kind: thread.kind,
    title: thread.title,
    projectId,
    situation: thread.situation,
    schedule: toListSchedule(thread.schedule),
    ...(thread.local ? { local: thread.local } : {}),
    status: lastRun?.status ?? null,
    phase: lastRun?.phase ?? null,
    lastRun: lastRun
      ? {
          id: lastRun.id,
          kind: lastRun.kind,
          status: lastRun.status,
          phase: lastRun.phase,
          createdAt: lastRun.createdAt.toISOString(),
          finishedAt: lastRun.finishedAt?.toISOString() ?? null,
        }
      : null,
    runCount: thread.runCount,
    createdAt: thread.createdAt.toISOString(),
    updatedAt: thread.lastActivityAt.toISOString(),
  };
}

/**
 * As threads (ADR 0045): listar por situacao, ler com as execucoes e decidir a situacao (revisar, reservar, finalizar, limpar).
 * Toda thread sai com projeto: a linha antiga sem projeto recebe o padrao da pessoa na primeira leitura e passa a te-lo.
 */
export class ThreadsService {
  constructor(
    private readonly threads: ThreadStore,
    /** O projeto padrao da pessoa, criado na primeira necessidade. */
    private readonly defaultProject: (userId: string) => Promise<string>,
  ) {}

  async list(query: ThreadListQuery, actor: AuthenticatedUser): Promise<ThreadPageDto> {
    const page = await this.threads.list(actor.userId, query);
    const items = await Promise.all(page.items.map(async (thread) => toThreadDto(thread, await this.projectOf(thread))));
    return { items, nextCursor: page.nextCursor };
  }

  async get(id: string, actor: AuthenticatedUser): Promise<ThreadDetailDto> {
    const thread = await this.threads.get(actor.userId, id);
    if (!thread) throw new NotFoundError("Thread not found");
    const projectId = await this.projectOf(thread);
    const runs = await this.threads.runs(actor.userId, id, THREAD_DETAIL_RUN_LIMIT);
    return {
      ...toThreadDto(thread, projectId),
      schedule: toDetailSchedule(thread.schedule),
      runs: runs.map((run) => toAgentRunDto({ ...run, projectId: run.projectId ?? projectId })),
    };
  }

  /**
   * A decisao da pessoa: Aguardando revisao, Reservadas ou Finalizadas (`null` nao existe mais). `routines` nao se escolhe: o
   * corpo a recusa antes de chegar aqui. A thread de uma tarefa agendada em pe recusa qualquer troca (409).
   */
  async setSituation(id: string, input: SetThreadSituationInput, actor: AuthenticatedUser): Promise<ThreadDetailDto> {
    await this.writeSituation(actor.userId, id, input.situation);
    return this.get(id, actor);
  }

  /**
   * A escrita sem a leitura de volta: as rotas de compatibilidade a usam. `NotFoundError`: a thread nao existe ou e de outro
   * usuario. `ConflictError`: a thread e uma tarefa agendada em pe (a rotina, ou a de uma vez que ainda nao terminou), que nao
   * muda de situacao: a saida e cancelar a rotina. A de uma vez que ja acabou e thread comum e muda.
   */
  async writeSituation(userId: string, id: string, situation: SetThreadSituationInput["situation"]): Promise<ThreadRecord> {
    const updated = await this.threads.setSituation(userId, id, situation);
    if (!updated) throw new NotFoundError("Thread not found");
    if (updated === "scheduled") throw new ConflictError("A scheduled thread takes no situation change: cancel the routine");
    return updated;
  }

  private async projectOf(thread: ThreadRecord): Promise<string> {
    if (thread.projectId !== null) return thread.projectId;
    const projectId = await this.defaultProject(thread.userId);
    await this.threads.assignProject(thread.userId, thread.id, projectId);
    return projectId;
  }
}
