import type { AgentsStore } from "./agents-store";
import { LeaseLostError, RunCancelledError, RunDeferredError, RunFailedError, WorkerShutdownError } from "./errors";
import type { AgentJob, AgentRun, JobFence } from "./records";
import { EXTERNALLY_CLAIMED_KINDS } from "./transcription-run";

/** Tudo o que um handler recebe do job que o worker pegou. */
export interface JobContext {
  store: AgentsStore;
  job: AgentJob;
  run: AgentRun;
  /** A prova de posse do job: passe-a a toda escrita da execucao. */
  fence: JobFence;
  /** Aborta no cancelamento, na perda do lease e no desligamento do worker; a razao e o erro correspondente. */
  signal: AbortSignal;
}

/** Roda o job. O que devolve fica em `agent_runs.result`; um erro fecha a execucao como falha (ver `RunFailedError`). */
export type JobHandler = (context: JobContext) => Promise<unknown>;

const AWAITING_USER = Symbol.for("repo.agents.awaitingUser");

/** O que o handler devolve quando o agente parou numa pergunta: o resultado da execucao, marcado (ver `awaitingUser`). */
export interface AwaitingUserOutcome<T = unknown> {
  readonly [AWAITING_USER]: true;
  readonly result: T;
}

/**
 * O handler devolve isto no lugar do resultado quando o agente parou numa pergunta para a pessoa (ADR 0046): o job fecha
 * concluido, mas a execucao fica `awaiting_user` (sem `finished_at`), com `result` como resultado. A resposta da pessoa abre
 * a execucao seguinte; quem a abre fecha esta como concluida.
 */
export function awaitingUser<T>(result: T): AwaitingUserOutcome<T> {
  return { [AWAITING_USER]: true, result };
}

export function isAwaitingUser(value: unknown): value is AwaitingUserOutcome {
  return typeof value === "object" && value !== null && (value as Record<symbol, unknown>)[AWAITING_USER] === true;
}

/** Uma execucao que deixou de rodar: acabou, ou voltou a fila para ser retomada (`resumable`). */
export interface StoppedRun {
  userId: string;
  runId: string;
  resumable: boolean;
}

export interface AgentWorkerOptions {
  store: AgentsStore;
  /** O handler de cada tipo de job; o worker so pega os tipos que tem handler. */
  handlers: Readonly<Record<string, JobHandler>>;
  /** Quantos jobs rodam ao mesmo tempo neste worker. */
  concurrency?: number;
  /** De quanto em quanto tempo renova o lease (o heartbeat tambem ve o pedido de cancelamento). Padrao: um terco do lease; 0 desliga. */
  heartbeatMs?: number;
  /** Os tipos cujo job quem os reserva por HTTP conduz: o worker nao recupera o lease deles (padrao: a transcricao). */
  externalKinds?: readonly string[];
  /**
   * De quanto em quanto tempo olha o pedido de cancelamento dos jobs que roda, independente do lease. Padrao:
   * `store.cancelPollMs` (2 s); 0 desliga (o pedido so chega no heartbeat).
   */
  cancelPollMs?: number;
  /**
   * Chamada depois de cada parada gravada: o fim, a nova tentativa, o adiamento, a devolucao no desligamento e a recuperacao do
   * lease vencido. Quem perdeu o lease nao chama nada: a execucao e de outro. Uma falha dela nao muda a execucao.
   */
  onRunStopped?: (run: StoppedRun) => Promise<void>;
  log?: (message: string, error?: unknown) => void;
}

interface Running {
  runId: string;
  fence: JobFence;
  controller: AbortController;
  done: Promise<void>;
}

/**
 * O laco do worker sobre a fila `agent_jobs`: recupera o que perdeu o lease, pega jobs, renova o lease enquanto o
 * handler roda e fecha o job e a execucao. Quem agenda os `tick` (um timer) e do app que hospeda o worker.
 */
export class AgentWorker {
  private readonly running = new Map<string, Running>();
  private readonly concurrency: number;
  private readonly heartbeatMs: number;
  private readonly cancelPollMs: number;
  private cancelTimer: ReturnType<typeof setInterval> | undefined;
  private polling = false;
  /** Os avisos de parada em andamento: fora de `running`, para nao segurar a vaga do job. */
  private readonly notices = new Set<Promise<void>>();

  constructor(private readonly options: AgentWorkerOptions) {
    this.concurrency = options.concurrency ?? 4;
    // Um terco do lease do proprio store: tres renovacoes perdidas antes de o lease vencer.
    this.heartbeatMs = options.heartbeatMs ?? Math.floor(options.store.leaseMs / 3);
    this.cancelPollMs = options.cancelPollMs ?? options.store.cancelPollMs;
  }

  /** Recupera, pega e comeca os jobs que cabem; devolve quantos comecou. Nao espera os handlers. */
  async tick(): Promise<number> {
    const { store, handlers } = this.options;
    // O job de quem o reserva por HTTP (a transcricao) tem o lease e as tentativas do dono: o worker nao o recupera.
    const recovered = await store.jobs.recover({ excludeKinds: this.options.externalKinds ?? EXTERNALLY_CLAIMED_KINDS });
    // Antes de pegar: o aviso de quem volta a fila nao chega depois de a retomada ter o token novo.
    await Promise.all(recovered.map((job) => this.stopped(job, job.status)));
    const free = this.concurrency - this.running.size;
    if (free <= 0) return 0;
    const claimed = await store.jobs.claim(Object.keys(handlers), free);
    for (const job of claimed) this.start(job);
    return claimed.length;
  }

  /** Espera os jobs em andamento terminarem, e os avisos deles. */
  async idle(): Promise<void> {
    await Promise.all([...this.running.values()].map((entry) => entry.done));
    await Promise.all(this.notices);
  }

  /** Pede o cancelamento e, se a execucao roda neste processo, aborta o signal dela na hora. */
  async cancel(runId: string, userId: string): Promise<"cancelled" | "requested" | "finished" | "not_found"> {
    const result = await this.options.store.jobs.requestCancel(runId, userId);
    if (result === "requested") this.abort(runId, new RunCancelledError());
    return result;
  }

  /** Desliga: aborta o que roda, devolve os jobs a fila na hora (sem gastar tentativa) e espera parar. */
  async shutdown(): Promise<void> {
    this.stopCancelPoll();
    for (const entry of this.running.values()) entry.controller.abort(new WorkerShutdownError());
    await this.idle();
  }

  /** Uma consulta so por worker, ligada enquanto ha job rodando: o pedido de cancelamento chega em ate `cancelPollMs`. */
  private ensureCancelPoll(): void {
    if (this.cancelTimer || this.cancelPollMs <= 0) return;
    this.cancelTimer = setInterval(() => void this.pollCancels(), this.cancelPollMs);
    this.cancelTimer.unref();
  }

  private stopCancelPoll(): void {
    if (this.cancelTimer) clearInterval(this.cancelTimer);
    this.cancelTimer = undefined;
  }

  private async pollCancels(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      const entries = [...this.running.values()].filter((entry) => !entry.controller.signal.aborted);
      const requested = new Set(await this.options.store.jobs.cancelRequested(entries.map((entry) => entry.fence)));
      for (const entry of entries) {
        if (requested.has(entry.fence.jobId)) entry.controller.abort(new RunCancelledError());
      }
    } catch (error) {
      // Uma falha passageira do banco nao derruba a execucao: a proxima consulta (ou o heartbeat) repete.
      this.options.log?.("Cancel poll failed", error);
    } finally {
      this.polling = false;
    }
  }

  private abort(runId: string, reason: Error): void {
    for (const entry of this.running.values()) {
      if (entry.runId === runId) entry.controller.abort(reason);
    }
  }

  private start(job: AgentJob): void {
    const controller = new AbortController();
    const done = this.runJob(job, controller)
      // Nada que um job faca derruba o worker: um erro que sobra aqui so e registrado.
      .catch((error: unknown) => this.options.log?.(`Job ${job.id} crashed the runner`, error))
      .finally(() => {
        this.running.delete(job.id);
        if (this.running.size === 0) this.stopCancelPoll();
      });
    this.running.set(job.id, { runId: job.runId, fence: { jobId: job.id, fencingToken: job.fencingToken }, controller, done });
    this.ensureCancelPoll();
  }

  private async runJob(job: AgentJob, controller: AbortController): Promise<void> {
    const { store, handlers, log } = this.options;
    const fence: JobFence = { jobId: job.id, fencingToken: job.fencingToken };
    let beating = false;
    const beat = async () => {
      if (beating || controller.signal.aborted) return;
      beating = true;
      try {
        const heartbeat = await store.jobs.heartbeat(fence);
        if (!heartbeat.held) controller.abort(new LeaseLostError(job.id));
        else if (heartbeat.cancelRequested) controller.abort(new RunCancelledError());
      } catch (error) {
        // Uma falha passageira do banco nao derruba a execucao: se o lease vencer, a proxima renovacao ve.
        log?.(`Heartbeat of job ${job.id} failed`, error);
      } finally {
        beating = false;
      }
    };
    const timer = this.heartbeatMs > 0 ? setInterval(() => void beat(), this.heartbeatMs) : undefined;
    timer?.unref();

    try {
      const run = await store.runs.get(job.runId);
      const handler = handlers[job.kind];
      if (!run || !handler) throw new RunFailedError(`Job ${job.id} has no run or no handler`, false);
      const result = await handler({ store, job, run, fence, signal: controller.signal });
      if (isAwaitingUser(result)) await this.close(fence, { status: "succeeded", result: result.result, awaitingUser: true });
      else await this.close(fence, { status: "succeeded", result });
    } catch (error) {
      await this.settle(job, fence, controller.signal, error);
    } finally {
      if (timer) clearInterval(timer);
    }
  }

  private async settle(job: AgentJob, fence: JobFence, signal: AbortSignal, error: unknown): Promise<void> {
    const reason = signal.aborted ? signal.reason : undefined;
    const cause = (type: new (...args: never[]) => Error) => error instanceof type || reason instanceof type;
    if (cause(LeaseLostError)) return this.options.log?.(`Job ${fence.jobId} lost its lease; its writes were dropped`);
    // Desligando, o job volta a fila na hora, sem gastar tentativa: outro worker o retoma de onde parou, sem esperar o lease.
    if (cause(WorkerShutdownError)) return this.release(fence);
    if (cause(RunCancelledError)) return this.close(fence, { status: "cancelled" });
    if (error instanceof RunDeferredError) return this.defer(job, fence, error.delayMs);
    const retryable = error instanceof RunFailedError ? error.retryable : true;
    const message = error instanceof Error ? error.message : String(error);
    this.options.log?.(`Job ${fence.jobId} failed`, error);
    await this.close(fence, { status: "failed", error: message, retryable });
  }

  private async defer(job: AgentJob, fence: JobFence, delayMs: number): Promise<void> {
    try {
      const status = await this.options.store.jobs.defer(fence, delayMs);
      void this.stopped(job, status);
    } catch (error) {
      if (error instanceof LeaseLostError) this.options.log?.(`Job ${fence.jobId} lost its lease before it could be deferred`);
      // O banco indisponivel: o lease vence e o `recover` o devolve a fila.
      else this.options.log?.(`Job ${fence.jobId} could not be deferred`, error);
    }
  }

  private async release(fence: JobFence): Promise<void> {
    try {
      const released = await this.options.store.jobs.release(fence, "shutdown");
      void this.stopped(released, released.status);
    } catch (error) {
      if (error instanceof LeaseLostError) this.options.log?.(`Job ${fence.jobId} lost its lease before it could be released`);
      // O banco indisponivel: o job fica `running`, o lease vence e o `recover` o devolve a fila, tambem sem gastar tentativa.
      else this.options.log?.(`Job ${fence.jobId} could not be released`, error);
    }
  }

  private async close(fence: JobFence, outcome: Parameters<AgentsStore["jobs"]["complete"]>[1]): Promise<void> {
    try {
      const closed = await this.options.store.jobs.complete(fence, outcome);
      void this.stopped(closed, closed.status);
    } catch (error) {
      if (error instanceof LeaseLostError) this.options.log?.(`Job ${fence.jobId} lost its lease before closing`);
      // O banco ocupado alem do busy_timeout: o job fica `running`, o lease vence e o `recover` o devolve a fila.
      else this.options.log?.(`Job ${fence.jobId} could not be closed`, error);
    }
  }

  /** O job que fica na fila sera retomado; qualquer outro estado e o fim da execucao. Nunca rejeita. */
  private stopped({ userId, runId }: Pick<AgentJob, "userId" | "runId">, status: AgentJob["status"]): Promise<void> {
    const { onRunStopped, log } = this.options;
    if (!onRunStopped) return Promise.resolve();
    const notice: Promise<void> = Promise.resolve()
      .then(() => onRunStopped({ userId, runId, resumable: status === "queued" }))
      .catch((error: unknown) => log?.(`The stop notice of run ${runId} failed`, error))
      .finally(() => this.notices.delete(notice));
    this.notices.add(notice);
    return notice;
  }
}
