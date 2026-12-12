import type { SetThreadSituationInput, TaskSituation, ThreadDetailDto, ThreadDto, ThreadPageDto, ThreadSituation } from "@repo/contracts";
import { toAgentRunDto } from "../agent-runs/agent-run.dto";
import { NotFoundError } from "../../common/http-errors";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";
import type { ThreadListQuery, ThreadRecord, ThreadStore } from "./thread-store";

/** Quantas execucoes o detalhe da thread devolve (as mais recentes). */
export const THREAD_DETAIL_RUN_LIMIT = 200;

/**
 * A escolha antiga de revisao (`TaskSituation`) na situacao da thread (ADR 0045): Para revisar espera revisao, Guardada reserva e
 * Revisada era o padrao, que na thread e nao ter situacao (a rotina volta a ser rotina).
 */
export function threadSituationOf(situation: TaskSituation): Exclude<ThreadSituation, "routines" | "finished"> | null {
  return situation === "to_review" ? "awaiting_review" : situation === "bookmarked" ? "reserved" : null;
}

/** A situacao da thread na escolha antiga, para os clientes que ainda a leem: o que nao e revisao pendente nem reserva e Revisada. */
export function taskSituationOfThread(situation: ThreadSituation | null): TaskSituation {
  return situation === "awaiting_review" ? "to_review" : situation === "reserved" ? "bookmarked" : "reviewed";
}

export function toThreadDto(thread: ThreadRecord, projectId: string): ThreadDto {
  const { lastRun } = thread;
  return {
    id: thread.id,
    kind: thread.kind,
    title: thread.title,
    projectId,
    situation: thread.situation,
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
    return { ...toThreadDto(thread, projectId), runs: runs.map((run) => toAgentRunDto({ ...run, projectId: run.projectId ?? projectId })) };
  }

  /**
   * A decisao da pessoa. `null` limpa; na rotina, limpar e voltar a Rotinas (ela nao sai da lista de rotinas por ser limpa).
   * `routines` nao se escolhe: o corpo a recusa antes de chegar aqui.
   */
  async setSituation(id: string, input: SetThreadSituationInput, actor: AuthenticatedUser): Promise<ThreadDetailDto> {
    await this.writeSituation(actor.userId, id, input.situation);
    return this.get(id, actor);
  }

  /** A escrita sem a leitura de volta: as rotas de compatibilidade a usam. `NotFoundError`: a thread nao existe ou e de outro usuario. */
  async writeSituation(userId: string, id: string, situation: SetThreadSituationInput["situation"]): Promise<ThreadRecord> {
    const current = await this.threads.get(userId, id);
    if (!current) throw new NotFoundError("Thread not found");
    const next = situation === null && current.kind === "routine" ? "routines" : situation;
    const updated = await this.threads.setSituation(userId, id, next);
    if (!updated) throw new NotFoundError("Thread not found");
    return updated;
  }

  private async projectOf(thread: ThreadRecord): Promise<string> {
    if (thread.projectId !== null) return thread.projectId;
    const projectId = await this.defaultProject(thread.userId);
    await this.threads.assignProject(thread.userId, thread.id, projectId);
    return projectId;
  }
}
