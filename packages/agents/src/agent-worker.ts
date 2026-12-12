import type { AgentsStore } from "./agents-store";
import { LeaseLostError, RunCancelledError, RunFailedError, WorkerShutdownError } from "./errors";
import type { AgentJob, AgentRun, JobFence } from "./records";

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

export interface AgentWorkerOptions {
  store: AgentsStore;
  /** O handler de cada tipo de job; o worker so pega os tipos que tem handler. */
  handlers: Readonly<Record<string, JobHandler>>;
  /** Quantos jobs rodam ao mesmo tempo neste worker. */
  concurrency?: number;
  /** De quanto em quanto tempo renova o lease (e ve o pedido de cancelamento). Padrao: um terco do lease; 0 desliga. */
  heartbeatMs?: number;
  log?: (message: string, error?: unknown) => void;
}

interface Running {
  runId: string;
  controller: AbortController;
  done: Promise<void>;
}

/**
 * O laco do worker sobre a fila `agent_jobs`: recupera o que perdeu o lease, pega jobs, renova o lease enquanto o
 * handler roda e fecha o job e a execucao. Quem agenda os `tick` (um timer, o supervisor) e do app que hospeda o worker.
 */
export class AgentWorker {
  private readonly running = new Map<string, Running>();
  private readonly concurrency: number;
  private readonly heartbeatMs: number;

  constructor(private readonly options: AgentWorkerOptions) {
    this.concurrency = options.concurrency ?? 4;
    // Um terco do lease do proprio store: tres renovacoes perdidas antes de o lease vencer.
    this.heartbeatMs = options.heartbeatMs ?? Math.floor(options.store.leaseMs / 3);
  }

  /** Recupera, pega e comeca os jobs que cabem; devolve quantos comecou. Nao espera os handlers. */
  async tick(): Promise<number> {
    const { store, handlers } = this.options;
    await store.jobs.recover();
    const free = this.concurrency - this.running.size;
    if (free <= 0) return 0;
    const claimed = await store.jobs.claim(Object.keys(handlers), free);
    for (const job of claimed) this.start(job);
    return claimed.length;
  }

  /** Espera os jobs em andamento terminarem. */
  async idle(): Promise<void> {
    await Promise.all([...this.running.values()].map((entry) => entry.done));
  }

  /** Pede o cancelamento e, se a execucao roda neste processo, aborta o signal dela na hora. */
  async cancel(runId: string, userId: string): Promise<"cancelled" | "requested" | "finished" | "not_found"> {
    const result = await this.options.store.jobs.requestCancel(runId, userId);
    if (result === "requested") this.abort(runId, new RunCancelledError());
    return result;
  }

  /** Desliga: aborta o que roda sem fechar os jobs (o lease vence e outro worker os retoma) e espera parar. */
  async shutdown(): Promise<void> {
    for (const entry of this.running.values()) entry.controller.abort(new WorkerShutdownError());
    await this.idle();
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
      .finally(() => this.running.delete(job.id));
    this.running.set(job.id, { runId: job.runId, controller, done });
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
      await this.close(fence, { status: "succeeded", result });
    } catch (error) {
      await this.settle(fence, controller.signal, error);
    } finally {
      if (timer) clearInterval(timer);
    }
  }

  private async settle(fence: JobFence, signal: AbortSignal, error: unknown): Promise<void> {
    const reason = signal.aborted ? signal.reason : undefined;
    const cause = (type: new (...args: never[]) => Error) => error instanceof type || reason instanceof type;
    if (cause(LeaseLostError)) return this.options.log?.(`Job ${fence.jobId} lost its lease; its writes were dropped`);
    // Desligando, o job fica como esta: o lease vence e outro worker o retoma de onde parou.
    if (cause(WorkerShutdownError)) return;
    if (cause(RunCancelledError)) return this.close(fence, { status: "cancelled" });
    const retryable = error instanceof RunFailedError ? error.retryable : true;
    const message = error instanceof Error ? error.message : String(error);
    this.options.log?.(`Job ${fence.jobId} failed`, error);
    await this.close(fence, { status: "failed", error: message, retryable });
  }

  private async close(fence: JobFence, outcome: Parameters<AgentsStore["jobs"]["complete"]>[1]): Promise<void> {
    try {
      await this.options.store.jobs.complete(fence, outcome);
    } catch (error) {
      if (error instanceof LeaseLostError) this.options.log?.(`Job ${fence.jobId} lost its lease before closing`);
      // O banco ocupado alem do busy_timeout: o job fica `running`, o lease vence e o `recover` o devolve a fila.
      else this.options.log?.(`Job ${fence.jobId} could not be closed`, error);
    }
  }
}
