import { isOpenAgentRun, type TranscriptionFailureCode, type TranscriptionResult, type TranscriptionStage } from "@repo/contracts";
import {
  type AgentRun,
  type AgentsStore,
  isTranscriptionPending,
  type JobFence,
  LeaseLostError,
  markTranscriptionPlaced,
  openTranscriptionRun,
  type TranscriptionToOpen,
} from "@repo/agents/store";
import type { ReserveUsage } from "@repo/agents/catalog";
import type { TranscriptionPlacement, TranscriptionRunsPort } from "@repo/domain";
import { HttpError } from "../../common/http-errors";
import { refusedByLimit } from "../requests/free-limit";
import {
  type FailedTranscription,
  type OpenedTranscription,
  type ReservedTranscription,
  TRANSCRIPTION_AWAITING_PHASE,
  TRANSCRIPTION_DELIVERED_PHASE,
  TRANSCRIPTION_FORMAT_RUN_KIND,
  TRANSCRIPTION_LEASE_MS,
  TRANSCRIPTION_RUN_KIND,
  TranscriptionLeaseLostError,
  type TranscriptionPlace,
  type TranscriptionRequestData,
  type TranscriptionRuns,
} from "./transcription-runs";

const FAILURE_CODES: readonly TranscriptionFailureCode[] = ["too_large", "private", "unavailable", "no_audio", "failed"];
/** Quantos pedidos recentes da pessoa a procura dos que falharam sem aviso no documento olha. */
const UNNOTICED_SCAN = 50;

/** O `leaseToken` do servico local: o job e o fencing token da reserva, opacos para ele. Outra reserva troca o token. */
const leaseTokenOf = (fence: JobFence): string => `${fence.jobId}:${fence.fencingToken}`;

function fenceOf(leaseToken: string): JobFence | undefined {
  const separator = leaseToken.lastIndexOf(":");
  if (separator <= 0) return undefined;
  const fencingToken = Number(leaseToken.slice(separator + 1));
  if (!Number.isSafeInteger(fencingToken) || fencingToken < 1) return undefined;
  return { jobId: leaseToken.slice(0, separator), fencingToken };
}

const isOpen = (run: Pick<AgentRun, "status">) => isOpenAgentRun(run.status);

function dataOf(run: AgentRun): TranscriptionRequestData {
  const payload = run.payload as { url?: string } | null;
  const meta = run.meta as Partial<TranscriptionRequestData>;
  return {
    url: String(payload?.url),
    day: String(meta.day),
    videoId: String(meta.videoId),
    ...(meta.readingTaskId ? { readingTaskId: meta.readingTaskId } : {}),
    ...(meta.artifactId ? { artifactId: meta.artifactId } : {}),
  };
}

/** O pedido de transcricao conta um (spec #436): a vaga gratis e tomada com a execucao; sem ela, `403` e nada e criado. */
async function openCounted(store: AgentsStore, reserve: ReserveUsage, userId: string, input: Omit<TranscriptionToOpen, "usage">, admin?: boolean) {
  const usage = await reserve({ userId, admin });
  try {
    return await openTranscriptionRun(store, userId, { ...input, usage });
  } catch (error) {
    throw refusedByLimit(error);
  }
}

/**
 * `TranscriptionRuns` sobre o `agents.db` (#354). A execucao `transcription` e idempotente por `external_key`
 * (`dia:video:n`: o mesmo video no mesmo dia, de novo, depois de terminado, e o `n` seguinte) e tem um job que o worker
 * nunca pega (nao ha handler do tipo): quem o reserva e a API, por tipo, usuario e fase, com o lease de
 * `TRANSCRIPTION_LEASE_MS`. O lease vencido volta o job para a fila por `recover` (so deste tipo) e, esgotadas as
 * `TRANSCRIPTION_MAX_ATTEMPTS` reservas, a execucao falha.
 */
export class AgentsStoreTranscriptionRuns implements TranscriptionRuns {
  constructor(
    private readonly store: AgentsStore,
    private readonly reserveUsage: ReserveUsage,
  ) {}

  async open(userId: string, input: { url: string; videoId: string; day: string }, options: { admin?: boolean } = {}): Promise<OpenedTranscription> {
    const { run, created } = await openCounted(this.store, this.reserveUsage, userId, input, options.admin);
    return { requestId: run.id, created, data: dataOf(run) };
  }

  async placed(userId: string, requestId: string, place: TranscriptionPlace): Promise<void> {
    await markTranscriptionPlaced(this.store, userId, requestId, place);
  }

  async reserve(userId: string): Promise<ReservedTranscription | undefined> {
    await this.store.jobs.recover({ kinds: [TRANSCRIPTION_RUN_KIND], userId });
    const [job] = await this.store.jobs.claim([TRANSCRIPTION_RUN_KIND], 1, {
      userId,
      phase: TRANSCRIPTION_AWAITING_PHASE,
      leaseMs: TRANSCRIPTION_LEASE_MS,
    });
    if (!job?.leaseUntil) return undefined;
    const run = await this.store.runs.get(job.runId, userId);
    if (!run) return undefined;
    return {
      requestId: run.id,
      url: dataOf(run).url,
      leaseToken: leaseTokenOf({ jobId: job.id, fencingToken: job.fencingToken }),
      leaseExpiresAt: job.leaseUntil,
    };
  }

  async unnoticed(userId: string): Promise<FailedTranscription[]> {
    const runs = await this.store.runs.list(userId, { kind: TRANSCRIPTION_RUN_KIND, limit: UNNOTICED_SCAN });
    return runs
      .filter((run) => run.status === "failed" && (run.meta as { noticePlaced?: boolean }).noticePlaced !== true)
      .map((run) => {
        const code = (run.meta as { failureCode?: TranscriptionFailureCode }).failureCode;
        return { requestId: run.id, code: code && FAILURE_CODES.includes(code) ? code : "failed", data: dataOf(run) };
      });
  }

  async noticePlaced(userId: string, requestId: string, place: TranscriptionPlace): Promise<void> {
    await this.store.runs.setMeta(requestId, { noticePlaced: true, ...place }, { userId, allowFinished: true });
  }

  async renew(
    userId: string,
    input: { requestId: string; leaseToken: string; progress: { stage: TranscriptionStage; percent: number } },
  ): Promise<{ leaseExpiresAt: Date } | undefined> {
    const fence = await this.held(userId, input.requestId, input.leaseToken, ["running"]);
    if (!fence) return undefined;
    const heartbeat = await this.store.jobs.heartbeat(fence, { leaseMs: TRANSCRIPTION_LEASE_MS });
    if (!heartbeat.held || heartbeat.cancelRequested) return undefined;
    await this.store.runs.setMeta(input.requestId, { progress: input.progress }, { userId });
    const job = await this.store.jobs.get(fence.jobId);
    return job?.leaseUntil ? { leaseExpiresAt: job.leaseUntil } : undefined;
  }

  async holding(userId: string, requestId: string, leaseToken: string): Promise<TranscriptionRequestData | undefined> {
    // `queued` com o mesmo token: o lease venceu e a recuperacao devolveu o job a fila, mas ninguem o reservou de novo.
    const fence = await this.held(userId, requestId, leaseToken, ["running", "queued"]);
    if (!fence) return undefined;
    const run = await this.store.runs.get(requestId, userId);
    return run ? dataOf(run) : undefined;
  }

  async accept(
    userId: string,
    input: { requestId: string; leaseToken: string; result: TranscriptionResult; artifactId: string },
  ): Promise<void> {
    const fence = fenceOf(input.leaseToken);
    if (!fence) throw new TranscriptionLeaseLostError();
    try {
      await this.store.jobs.complete(
        fence,
        { status: "succeeded", result: input.result },
        {
          lenient: true,
          phase: TRANSCRIPTION_DELIVERED_PHASE,
          meta: { artifactId: input.artifactId },
          // Na mesma transacao que fecha a execucao: nao ha janela entre "entregue" e "formatacao pedida".
          followUp: {
            userId,
            kind: TRANSCRIPTION_FORMAT_RUN_KIND,
            externalKey: input.requestId,
            dedupeKey: input.requestId,
            payload: { transcriptionRunId: input.requestId, artifactId: input.artifactId },
          },
        },
      );
    } catch (error) {
      throw asLeaseLost(error);
    }
  }

  async reject(userId: string, input: { requestId: string; leaseToken: string; code: TranscriptionFailureCode }): Promise<void> {
    const fence = await this.held(userId, input.requestId, input.leaseToken, ["running", "queued"]);
    if (!fence) throw new TranscriptionLeaseLostError();
    try {
      await this.store.jobs.complete(
        fence,
        { status: "failed", error: input.code, retryable: false },
        { lenient: true, phase: "failed", meta: { failureCode: input.code } },
      );
    } catch (error) {
      throw asLeaseLost(error);
    }
  }

  async openOf(userId: string, requestId: string): Promise<TranscriptionRequestData | undefined> {
    const run = await this.store.runs.get(requestId, userId);
    if (!run || run.kind !== TRANSCRIPTION_RUN_KIND || !(await this.isPending(userId, run))) return undefined;
    return dataOf(run);
  }

  async cancel(userId: string, requestId: string): Promise<boolean> {
    const run = await this.store.runs.get(requestId, userId);
    if (!run || run.kind !== TRANSCRIPTION_RUN_KIND) return false;
    if (isOpen(run)) {
      // O servico local nao olha o pedido de cancelamento: o job sai da fila na hora e o lease dele deixa de valer.
      return (await this.store.jobs.requestCancel(requestId, userId, { immediate: true })) === "cancelled";
    }
    const format = await this.formatRunOf(userId, run);
    if (!format || !isOpen(format)) return false;
    await this.store.jobs.requestCancel(format.id, userId);
    return true;
  }

  private isPending(userId: string, run: AgentRun): Promise<boolean> {
    return isTranscriptionPending(this.store, userId, run);
  }

  private formatRunOf(userId: string, run: AgentRun): Promise<AgentRun | undefined> {
    return this.store.runs.findByExternalKey(userId, TRANSCRIPTION_FORMAT_RUN_KIND, run.id);
  }

  /** O fencing token da reserva, se o job e dele: da pessoa, do pedido, de uma execucao `transcription` aberta, no estado pedido. */
  private async held(userId: string, requestId: string, leaseToken: string, statuses: readonly ("running" | "queued")[]): Promise<JobFence | undefined> {
    const fence = fenceOf(leaseToken);
    if (!fence) return undefined;
    const job = await this.store.jobs.get(fence.jobId);
    if (!job || job.userId !== userId || job.runId !== requestId || job.kind !== TRANSCRIPTION_RUN_KIND) return undefined;
    if (job.fencingToken !== fence.fencingToken || !statuses.includes(job.status as "running" | "queued")) return undefined;
    const run = await this.store.runs.get(requestId, userId);
    return run && isOpen(run) ? fence : undefined;
  }
}

function asLeaseLost(error: unknown): unknown {
  return error instanceof LeaseLostError ? new TranscriptionLeaseLostError() : error;
}

const unavailable = (): never => {
  throw new HttpError(503, "The agents database is not configured on this server");
};

/** O que a API usa quando nao abriu o `agents.db`: as rotas da transcricao respondem 503, como o relato de deploy. */
export const unavailableTranscriptionRuns: TranscriptionRuns = {
  open: unavailable, placed: unavailable, reserve: unavailable, unnoticed: unavailable, noticePlaced: unavailable,
  renew: unavailable, holding: unavailable, accept: unavailable, reject: unavailable, openOf: unavailable, cancel: unavailable,
};

/**
 * A porta das execucoes `transcription` que o lote do agente usa (`apply_changes`, ADR 0053), sobre o `agents.db`: abrir
 * (idempotente por dia e video), marcar como gravada e descartar a que o reenvio de uma chamada abriu a toa. E a mesma do
 * worker (`createTranscriptionRunsPort`), que a API nao pode importar; as duas dividem so as funcoes de `@repo/agents/store`.
 */
export function createTranscriptionRunsPort(store: AgentsStore, reserve: ReserveUsage): TranscriptionRunsPort {
  return {
    async open(userId, input) {
      const { run, created } = await openCounted(store, reserve, userId, input);
      const meta = run.meta as { readingTaskId?: string; artifactId?: string };
      const placement: TranscriptionPlacement | undefined =
        meta.readingTaskId && meta.artifactId ? { readingTaskId: meta.readingTaskId, artifactId: meta.artifactId } : undefined;
      return { requestId: run.id, created, ...(placement ? { placement } : {}) };
    },
    async placed(userId, requestId, place) {
      await markTranscriptionPlaced(store, userId, requestId, place);
    },
    async discard(userId, requestId) {
      await store.jobs.requestCancel(requestId, userId, { immediate: true });
    },
  };
}
