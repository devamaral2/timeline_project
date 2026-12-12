import { rowDecoder, sql, type Tx } from "@repo/sqlite";
import { LeaseLostError } from "./errors";
import { appendInTransaction } from "./events-repository";
import type { AgentJob, JobFence, NewRunEvent } from "./records";
import type { StoreContext } from "./store-context";
import { jobsTable } from "./tables";

const projection = jobsTable.select();
const decoder = rowDecoder(jobsTable.columns);

export type JobOutcome =
  | { status: "succeeded"; result?: unknown }
  | { status: "failed"; error: string; retryable: boolean }
  | { status: "cancelled" };

export interface HeartbeatResult {
  /** Falso: o lease acabou ou outro worker o tem; o worker para e nao grava mais nada. */
  held: boolean;
  /** Alguem pediu o cancelamento; o worker aborta o `AbortSignal` da execucao. */
  cancelRequested: boolean;
}

export type CancelResult = "cancelled" | "requested" | "finished" | "not_found";

export class JobsRepository {
  constructor(private readonly context: StoreContext) {}

  async get(id: string): Promise<AgentJob | undefined> {
    return this.context.database.get(sql`SELECT ${projection} FROM agent_jobs WHERE id = ${id}`, decoder);
  }

  async forRun(runId: string): Promise<AgentJob | undefined> {
    return this.context.database.get(
      sql`SELECT ${projection} FROM agent_jobs WHERE run_id = ${runId} ORDER BY id DESC LIMIT 1`,
      decoder,
    );
  }

  /**
   * Pega ate `limit` jobs prontos dos tipos que o worker sabe executar, com lease e um fencing token novo. Um job com
   * `concurrency_key` so sai quando nenhum outro da chave roda ou espera antes dele. Escolher, marcar o job e marcar a
   * execucao sao uma escrita so: o escritor unico com `BEGIN IMMEDIATE` serializa dois `claim`.
   */
  async claim(kinds: readonly string[], limit: number): Promise<AgentJob[]> {
    if (kinds.length === 0 || limit <= 0) return [];
    const { database, now, leaseMs } = this.context;
    return database.transaction(async (tx) => {
      const at = now();
      const claimed = await tx.all(
        sql`UPDATE agent_jobs SET status = 'running', attempts = attempts + 1, fencing_token = fencing_token + 1,
            lease_until = ${new Date(at.getTime() + leaseMs)}, updated_at = ${at}
          WHERE id IN (
            SELECT j.id FROM agent_jobs j
            WHERE j.status = 'queued' AND j.available_at <= ${at} AND j.cancel_requested = 0
              AND j.kind IN ${sql.in(kinds)}
              AND (j.concurrency_key IS NULL OR NOT EXISTS (
                SELECT 1 FROM agent_jobs other
                WHERE other.concurrency_key = j.concurrency_key AND other.id <> j.id
                  AND (other.status = 'running' OR (other.status = 'queued' AND other.id < j.id))))
            ORDER BY j.available_at, j.id
            LIMIT ${limit})
          RETURNING ${projection}`,
        decoder,
      );
      if (claimed.length > 0) {
        await tx.execute(
          sql`UPDATE agent_runs SET status = 'running', started_at = coalesce(started_at, ${at}), updated_at = ${at}
            WHERE id IN ${sql.in(claimed.map((job) => job.runId))}`,
        );
      }
      return claimed;
    });
  }

  /** Renova o lease. Confere o fencing token: o worker atrasado nao renova o lease de quem o substituiu. */
  async heartbeat(fence: JobFence): Promise<HeartbeatResult> {
    const { database, now, leaseMs } = this.context;
    const at = now();
    const result = await database.execute<{ cancelRequested: boolean }>(
      sql`UPDATE agent_jobs SET lease_until = ${new Date(at.getTime() + leaseMs)}, updated_at = ${at}
        WHERE id = ${fence.jobId} AND fencing_token = ${fence.fencingToken} AND status = 'running'
          AND lease_until > ${at}
        RETURNING cancel_requested AS "cancelRequested"`,
      rowDecoder({ cancelRequested: jobsTable.columns.cancelRequested }),
    );
    const row = result.rows[0];
    return { held: row !== undefined, cancelRequested: row?.cancelRequested ?? false };
  }

  /**
   * Dos jobs que este worker roda, os que tem pedido de cancelamento valendo (o fencing token ainda e o dele). So le,
   * pela conexao somente leitura: e a consulta barata que o worker repete a cada `cancelPollMs`.
   */
  async cancelRequested(fences: readonly JobFence[]): Promise<string[]> {
    if (fences.length === 0) return [];
    const rows = await this.context.database.all(
      sql`SELECT id AS "id", fencing_token AS "fencingToken" FROM agent_jobs
        WHERE id IN ${sql.in(fences.map((fence) => fence.jobId))} AND status = 'running' AND cancel_requested = 1`,
      rowDecoder({ id: jobsTable.columns.id, fencingToken: jobsTable.columns.fencingToken }),
    );
    const mine = new Map(fences.map((fence) => [fence.jobId, fence.fencingToken]));
    return rows.filter((row) => mine.get(row.id) === row.fencingToken).map((row) => row.id);
  }

  /**
   * Fecha o job e a execucao juntos, so se o worker ainda e o dono (`LeaseLostError` se nao for). Uma falha
   * `retryable` com tentativa sobrando devolve o job para a fila, com espera crescente; o log recebe o registro.
   */
  async complete(fence: JobFence, outcome: JobOutcome): Promise<AgentJob> {
    const { database, now, retryDelayMs } = this.context;
    return database.transaction(async (tx) => {
      const at = now();
      const current = await tx.get(
        sql`SELECT ${projection} FROM agent_jobs
          WHERE id = ${fence.jobId} AND fencing_token = ${fence.fencingToken} AND status = 'running'
            AND lease_until > ${at}`,
        decoder,
      );
      if (!current) throw new LeaseLostError(fence.jobId);

      const retry = outcome.status === "failed" && outcome.retryable && current.attempts < current.maxAttempts;
      const jobStatus = retry ? "queued" : outcome.status;
      const error = outcome.status === "failed" ? outcome.error : null;
      const finished = jobStatus === "queued" ? null : at;
      await tx.execute(
        sql`UPDATE agent_jobs SET status = ${jobStatus}, error = ${error}, lease_until = NULL,
            available_at = ${retry ? new Date(at.getTime() + retryDelayMs(current.attempts)) : current.availableAt},
            updated_at = ${at}, finished_at = ${finished}
          WHERE id = ${current.id}`,
      );
      await settleRun(tx, current, jobStatus, outcome, error, at, retry);
      return { ...current, status: jobStatus, error, leaseUntil: null, updatedAt: at, finishedAt: finished };
    });
  }

  /**
   * Devolve a fila os jobs cujo worker sumiu (lease vencido); um sem tentativa sobrando falha, e um com cancelamento
   * pedido termina cancelado. Devolve os jobs tocados.
   */
  async recover(): Promise<AgentJob[]> {
    const { database, now } = this.context;
    return database.transaction(async (tx) => {
      const at = now();
      const expired = await tx.all(
        sql`SELECT ${projection} FROM agent_jobs WHERE status = 'running' AND lease_until <= ${at} ORDER BY id`,
        decoder,
      );
      const touched: AgentJob[] = [];
      for (const job of expired) {
        const cancelled = job.cancelRequested;
        const exhausted = job.attempts >= job.maxAttempts;
        const status = cancelled ? "cancelled" : exhausted ? "failed" : "queued";
        const error = cancelled ? null : "Worker lease expired";
        const finished = status === "queued" ? null : at;
        await tx.execute(
          sql`UPDATE agent_jobs SET status = ${status}, error = ${error}, lease_until = NULL, available_at = ${at},
              updated_at = ${at}, finished_at = ${finished}
            WHERE id = ${job.id}`,
        );
        const events: NewRunEvent[] = [{ type: "job.lease_expired", payload: { attempt: job.attempts } }];
        if (status !== "queued") events.push({ type: "run.finished", payload: { status, error } });
        await tx.execute(
          sql`UPDATE agent_runs SET status = ${status}, error = ${status === "failed" ? error : null},
              updated_at = ${at}, finished_at = ${finished}
            WHERE id = ${job.runId}`,
        );
        await appendInTransaction(tx, job.runId, events, at);
        touched.push({ ...job, status, error, leaseUntil: null, updatedAt: at, finishedAt: finished });
      }
      return touched;
    });
  }

  /**
   * Pede o cancelamento da execucao. O job que ainda espera na fila termina cancelado na hora; o que roda recebe o
   * pedido e o worker o ve na proxima consulta do cancelamento (`cancelPollMs`, 2 s por padrao: a latencia entre processos), ou
   * na hora, no processo que o roda.
   */
  async requestCancel(runId: string, userId: string): Promise<CancelResult> {
    const { database, now } = this.context;
    return database.transaction((tx) => requestCancelIn(tx, runId, userId, now()));
  }
}

/** `requestCancel` na transacao de quem chama (excluir uma tarefa agendada cancela a execucao aberta junto). */
export async function requestCancelIn(tx: Tx, runId: string, userId: string, at: Date): Promise<CancelResult> {
  const job = await tx.get(
    sql`SELECT ${projection} FROM agent_jobs WHERE run_id = ${runId} AND user_id = ${userId}
      ORDER BY id DESC LIMIT 1`,
    decoder,
  );
  if (!job) return "not_found";
  if (job.status === "queued") {
    await tx.execute(
      sql`UPDATE agent_jobs SET status = 'cancelled', updated_at = ${at}, finished_at = ${at} WHERE id = ${job.id}`,
    );
    await tx.execute(
      sql`UPDATE agent_runs SET status = 'cancelled', updated_at = ${at}, finished_at = ${at} WHERE id = ${runId}`,
    );
    await appendInTransaction(tx, runId, [{ type: "run.finished", payload: { status: "cancelled" } }], at);
    return "cancelled";
  }
  if (job.status === "running") {
    await tx.execute(sql`UPDATE agent_jobs SET cancel_requested = 1, updated_at = ${at} WHERE id = ${job.id}`);
    return "requested";
  }
  return "finished";
}

/** A execucao acompanha o job: quem o fecha, fecha as duas coisas na mesma transacao. */
async function settleRun(
  tx: Tx,
  job: AgentJob,
  jobStatus: AgentJob["status"],
  outcome: JobOutcome,
  error: string | null,
  at: Date,
  retry: boolean,
): Promise<void> {
  const result = outcome.status === "succeeded" && outcome.result !== undefined ? outcome.result : null;
  const finished = jobStatus === "queued" ? null : at;
  await tx.execute(
    sql`UPDATE agent_runs SET status = ${jobStatus}, error = ${error},
        result = ${result === null ? null : sql.json(result)}, updated_at = ${at}, finished_at = ${finished}
      WHERE id = ${job.runId}`,
  );
  const event: NewRunEvent = retry
    ? { type: "run.retry", payload: { attempt: job.attempts, error } }
    : { type: "run.finished", payload: { status: jobStatus, error } };
  await appendInTransaction(tx, job.runId, [event], at);
}
