import { maskSecrets, type RecordEntry, sanitizeEntries, sanitizeEntry, sanitizeForRecord } from "@repo/sanitizer";
import { jsonMerge, rowDecoder, sql, type Tx } from "@repo/sqlite";
import { LeaseLostError } from "./errors";
import { type EnqueueRunInput, enqueueInTransaction } from "./enqueue";
import { appendInTransaction } from "./events-repository";
import type { AgentJob, JobFence } from "./records";
import { promoteFinishedOnceOfRunIn } from "./schedule-state";
import type { StoreContext } from "./store-context";
import { jobsTable } from "./tables";
import { TOO_MANY_INTERRUPTIONS } from "./free-slot";
import { refundFreeSlotIn } from "./usage-repository";

const projection = jobsTable.select();
const decoder = rowDecoder(jobsTable.columns);

export type JobOutcome =
  /** `awaitingUser`: o job conclui, mas a execucao para numa pergunta (`awaiting_user`, sem `finished_at`; ADR 0046). */
  | { status: "succeeded"; result?: unknown; awaitingUser?: boolean }
  | { status: "failed"; error: string; retryable: boolean }
  | { status: "cancelled" };

export interface HeartbeatResult {
  /** Falso: o lease acabou ou outro worker o tem; o worker para e nao grava mais nada. */
  held: boolean;
  /** Alguem pediu o cancelamento; o worker aborta o `AbortSignal` da execucao. */
  cancelRequested: boolean;
}

export type CancelResult = "cancelled" | "requested" | "finished" | "not_found";

/**
 * Quem reserva jobs fora do worker (a transcricao: a API os reserva para o servico local, por HTTP) escolhe pelo usuario e
 * pela fase da execucao e traz o lease do proprio fluxo, que nao e o do worker.
 */
export interface ClaimOptions {
  /** So os jobs deste usuario. */
  userId?: string;
  /** So os jobs cuja execucao esta nesta fase (`agent_runs.phase`). */
  phase?: string;
  /** O lease desta reserva, no lugar do `leaseMs` do store. */
  leaseMs?: number;
}

export interface HeartbeatOptions {
  /** O lease desta renovacao, no lugar do `leaseMs` do store (o mesmo de quem reservou). */
  leaseMs?: number;
}

export interface CompleteOptions {
  /**
   * O fencing token basta: vale tambem com o lease vencido (o job ainda `running`) e com o job que a recuperacao devolveu
   * a fila sem que ninguem o reservasse de novo (`queued`, mesmo token). Quem reserva por HTTP nao perde a entrega que
   * chegou depois do lease. Uma nova reserva troca o token, e o antigo deixa de valer.
   */
  lenient?: boolean;
  /** A fase em que a execucao termina. */
  phase?: string;
  /** Mesclado aos metadados da execucao. */
  meta?: Record<string, unknown>;
  /** A execucao que nasce na mesma transacao que o fim deste job (so se o fim valer): o proximo passo do fluxo, na thread desta. */
  followUp?: EnqueueRunInput;
}

export interface RecoverOptions {
  /** So os jobs deste usuario: quem reserva para uma pessoa recupera os dela. */
  userId?: string;
  /** So os jobs destes tipos: cada dono recupera os seus (o worker, os que tem handler; a API, os que ela reserva). */
  kinds?: readonly string[];
  /** Nao os jobs destes tipos: o worker deixa os de quem os reserva por HTTP, que tem o lease e as tentativas do dono. */
  excludeKinds?: readonly string[];
}

export interface CancelOptions {
  /** Cancela tambem o job que roda, sem esperar o worker: o de quem reserva por HTTP nao tem worker que olhe o pedido. */
  immediate?: boolean;
}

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
   *
   * A vez e de uma pessoa de cada vez, e cada vaga e escolhida sozinha (a anterior ja conta como rodando): leva quem tem menos
   * jobs rodando; no empate, quem espera a vez ha mais tempo (nunca atendida, depois a atendida ha mais tempo); e, ainda
   * empatados, o job mais antigo. Entre os jobs da mesma pessoa a ordem de chegada nao muda. So contam os tipos deste claim: o
   * job que outro processo roda nao tira a vez de ninguem aqui.
   */
  async claim(kinds: readonly string[], limit: number, options: ClaimOptions = {}): Promise<AgentJob[]> {
    if (kinds.length === 0 || limit <= 0) return [];
    const { database, now } = this.context;
    const leaseMs = options.leaseMs ?? this.context.leaseMs;
    const owner = options.userId === undefined ? sql.empty : sql` AND j.user_id = ${options.userId}`;
    const phase = options.phase === undefined ? sql.empty : sql` AND j.run_id IN (SELECT id FROM agent_runs WHERE phase = ${options.phase})`;
    return database.transaction(async (tx) => {
      const at = now();
      const claimed: AgentJob[] = [];
      while (claimed.length < limit) {
        const [job] = await tx.all(
          sql`UPDATE agent_jobs SET status = 'running', attempts = attempts + 1, fencing_token = fencing_token + 1,
              lease_until = ${new Date(at.getTime() + leaseMs)}, claimed_at = ${at}, updated_at = ${at}
            WHERE id IN (
              SELECT j.id FROM agent_jobs j
              WHERE j.status = 'queued' AND j.available_at <= ${at} AND j.cancel_requested = 0
                AND j.kind IN ${sql.in(kinds)}${owner}${phase}
                AND (j.concurrency_key IS NULL OR NOT EXISTS (
                  SELECT 1 FROM agent_jobs other
                  WHERE other.concurrency_key = j.concurrency_key AND other.id <> j.id
                    AND (other.status = 'running' OR (other.status = 'queued' AND other.id < j.id))))
              ORDER BY
                (SELECT count(*) FROM agent_jobs mine
                  WHERE mine.user_id = j.user_id AND mine.status = 'running' AND mine.kind IN ${sql.in(kinds)}),
                coalesce((SELECT max(served.claimed_at) FROM agent_jobs served
                  WHERE served.user_id = j.user_id AND served.claimed_at IS NOT NULL AND served.kind IN ${sql.in(kinds)}), ''),
                j.available_at, j.id
              LIMIT 1)
            RETURNING ${projection}`,
          decoder,
        );
        if (!job) break;
        claimed.push(job);
      }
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
  async heartbeat(fence: JobFence, options: HeartbeatOptions = {}): Promise<HeartbeatResult> {
    const { database, now } = this.context;
    const leaseMs = options.leaseMs ?? this.context.leaseMs;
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
  async complete(fence: JobFence, outcome: JobOutcome, options: CompleteOptions = {}): Promise<AgentJob> {
    const { database, now, retryDelayMs } = this.context;
    return database.transaction(async (tx) => {
      const at = now();
      const holding = options.lenient
        ? sql`status IN ('running', 'queued')`
        : sql`status = 'running' AND lease_until > ${at}`;
      const current = await tx.get(
        sql`SELECT ${projection} FROM agent_jobs WHERE id = ${fence.jobId} AND fencing_token = ${fence.fencingToken} AND ${holding}`,
        decoder,
      );
      if (!current) throw new LeaseLostError(fence.jobId);

      // Pedido de cancelamento vence a nova tentativa: o job que falha por motivo passageiro depois do pedido termina
      // cancelado, em vez de voltar para a fila (onde ninguem o cancelaria e a chave de concorrencia ficaria presa).
      const cancelledByRequest = current.cancelRequested && outcome.status === "failed" && outcome.retryable;
      const retry = !cancelledByRequest && outcome.status === "failed" && outcome.retryable && current.attempts < current.maxAttempts;
      const jobStatus = cancelledByRequest ? "cancelled" : retry ? "queued" : outcome.status;
      const error = cancelledByRequest ? null : outcome.status === "failed" ? maskSecrets(outcome.error) : null;
      const finished = jobStatus === "queued" ? null : at;
      await tx.execute(
        sql`UPDATE agent_jobs SET status = ${jobStatus}, error = ${error}, lease_until = NULL,
            available_at = ${retry ? new Date(at.getTime() + retryDelayMs(current.attempts)) : current.availableAt},
            updated_at = ${at}, finished_at = ${finished}
          WHERE id = ${current.id}`,
      );
      await settleRun(tx, current, jobStatus, outcome, error, at, retry);
      if (jobStatus !== "queued") {
        // A falha que ainda podia tentar de novo e chegou ao fim esgotou as tentativas.
        const exhausted = outcome.status === "failed" && outcome.retryable;
        await refundFreeSlotIn(tx, this.context, current.runId, { status: jobStatus as "succeeded" | "failed" | "cancelled", error, exhausted }, at);
      }
      // A execucao agendada de uma vez que acabou deixa de esperar: a thread dela vira comum (ADR 0045).
      if (jobStatus !== "queued") await promoteFinishedOnceOfRunIn(tx, current.runId, at);
      if (jobStatus !== "queued") {
        if (options.phase !== undefined) await tx.execute(sql`UPDATE agent_runs SET phase = ${options.phase} WHERE id = ${current.runId}`);
        if (options.meta !== undefined) {
          await tx.execute(sql`UPDATE agent_runs SET meta = ${jsonMerge(sql.raw("meta"), options.meta)} WHERE id = ${current.runId}`);
        }
        // O proximo passo e da mesma thread: a execucao que acabou o causou (a de formatacao da transcricao entregue).
        // E passo de um fluxo ja aceito, e do sistema: uma recusa aqui desfaria o fim do job que acabou.
        if (options.followUp) await enqueueInTransaction(tx, this.context, { originRunId: current.runId, ...options.followUp, systemOwned: true });
      }
      return { ...current, status: jobStatus, error, leaseUntil: null, updatedAt: at, finishedAt: finished };
    });
  }

  /**
   * O job que roda volta a fila para daqui a `delayMs`, sem culpa de ninguem: a tentativa e devolvida e nenhuma interrupcao e
   * somada. A execucao volta a `queued`, sem linha no log (quem adiou diz por que). Com cancelamento pedido, termina cancelado.
   * Devolve o estado em que ficou. `LeaseLostError` se o job nao e mais dele.
   */
  async defer(fence: JobFence, delayMs: number): Promise<"queued" | "cancelled"> {
    const { database, now } = this.context;
    return database.transaction(async (tx) => {
      const at = now();
      const current = await tx.get(
        sql`SELECT ${projection} FROM agent_jobs
          WHERE id = ${fence.jobId} AND fencing_token = ${fence.fencingToken} AND status = 'running'`,
        decoder,
      );
      if (!current) throw new LeaseLostError(fence.jobId);
      const cancelled = current.cancelRequested;
      const status = cancelled ? "cancelled" : "queued";
      const finished = cancelled ? at : null;
      await tx.execute(
        sql`UPDATE agent_jobs SET status = ${status}, attempts = ${Math.max(0, current.attempts - 1)}, lease_until = NULL,
            available_at = ${new Date(at.getTime() + delayMs)}, updated_at = ${at}, finished_at = ${finished}
          WHERE id = ${current.id}`,
      );
      await tx.execute(sql`UPDATE agent_runs SET status = ${status}, updated_at = ${at}, finished_at = ${finished} WHERE id = ${current.runId}`);
      if (cancelled) {
        await appendInTransaction(tx, current.runId, [sanitizeEntry({ type: "run.finished", payload: { status } })], at);
        await promoteFinishedOnceOfRunIn(tx, current.runId, at);
        await refundFreeSlotIn(tx, this.context, current.runId, { status: "cancelled" }, at);
      }
      return status;
    });
  }

  /**
   * O worker que desliga devolve o job a fila na hora, sem esperar o lease vencer: a tentativa e devolvida e soma uma
   * interrupcao (`interruptedIn`). `LeaseLostError` se o job nao e mais dele.
   */
  async release(fence: JobFence, reason: "shutdown"): Promise<AgentJob> {
    const { database, now } = this.context;
    return database.transaction(async (tx) => {
      const at = now();
      const current = await tx.get(
        sql`SELECT ${projection} FROM agent_jobs
          WHERE id = ${fence.jobId} AND fencing_token = ${fence.fencingToken} AND status = 'running'`,
        decoder,
      );
      if (!current) throw new LeaseLostError(fence.jobId);
      return interruptedIn(tx, this.context, current, at, { type: "job.released", payload: { reason }, error: "Worker shutting down" });
    });
  }

  /**
   * Devolve a fila os jobs cujo worker sumiu (lease vencido). E uma interrupcao de infraestrutura, nao uma falha do job:
   * a tentativa e devolvida e soma uma interrupcao; passou do teto, o job falha, e um com cancelamento pedido termina
   * cancelado. Devolve os jobs tocados.
   */
  async recover(options: RecoverOptions = {}): Promise<AgentJob[]> {
    const { database, now } = this.context;
    if (options.kinds?.length === 0) return [];
    const kinds = options.kinds === undefined ? sql.empty : sql` AND kind IN ${sql.in(options.kinds)}`;
    const owner = options.userId === undefined ? sql.empty : sql` AND user_id = ${options.userId}`;
    const excluded = options.excludeKinds?.length ? sql` AND kind NOT IN ${sql.in(options.excludeKinds)}` : sql.empty;
    const scope = sql`${kinds}${owner}${excluded}`;
    return database.transaction(async (tx) => {
      const at = now();
      const expired = await tx.all(
        sql`SELECT ${projection} FROM agent_jobs WHERE status = 'running' AND lease_until <= ${at}${scope} ORDER BY id`,
        decoder,
      );
      const touched: AgentJob[] = [];
      for (const job of expired) {
        touched.push(await interruptedIn(tx, this.context, job, at, { type: "job.lease_expired", payload: {}, error: "Worker lease expired" }));
      }
      return touched;
    });
  }

  /**
   * Pede o cancelamento da execucao. O job que ainda espera na fila termina cancelado na hora; o que roda recebe o
   * pedido e o worker o ve na proxima consulta do cancelamento (`cancelPollMs`, 2 s por padrao: a latencia entre processos), ou
   * na hora, no processo que o roda.
   */
  async requestCancel(runId: string, userId: string, options: CancelOptions = {}): Promise<CancelResult> {
    const { database, now } = this.context;
    return database.transaction((tx) => requestCancelIn(tx, this.context, runId, userId, now(), options.immediate === true));
  }
}

/** `requestCancel` na transacao de quem chama (excluir uma tarefa agendada cancela a execucao aberta junto). */
export async function requestCancelIn(tx: Tx, context: StoreContext, runId: string, userId: string, at: Date, immediate = false): Promise<CancelResult> {
  const job = await tx.get(
    sql`SELECT ${projection} FROM agent_jobs WHERE run_id = ${runId} AND user_id = ${userId}
      ORDER BY id DESC LIMIT 1`,
    decoder,
  );
  if (!job) return "not_found";
  if (job.status === "queued" || (immediate && job.status === "running")) {
    await tx.execute(
      sql`UPDATE agent_jobs SET status = 'cancelled', updated_at = ${at}, finished_at = ${at} WHERE id = ${job.id}`,
    );
    await tx.execute(
      sql`UPDATE agent_runs SET status = 'cancelled', updated_at = ${at}, finished_at = ${at} WHERE id = ${runId}`,
    );
    await appendInTransaction(tx, runId, [sanitizeEntry({ type: "run.finished", payload: { status: "cancelled" } })], at);
    await promoteFinishedOnceOfRunIn(tx, runId, at);
    await refundFreeSlotIn(tx, context, runId, { status: "cancelled" }, at);
    return "cancelled";
  }
  if (job.status === "running") {
    await tx.execute(sql`UPDATE agent_jobs SET cancel_requested = 1, updated_at = ${at} WHERE id = ${job.id}`);
    return "requested";
  }
  return "finished";
}

/**
 * O job `running` que a infraestrutura interrompeu (o worker desligou, o lease venceu) sai do worker sem culpa dele: volta
 * para a fila com a tentativa devolvida e uma interrupcao somada, e a execucao volta junto. Passou do teto de interrupcoes,
 * falha ("Too many interruptions"); com cancelamento pedido, termina cancelado (o pedido vence e nao soma interrupcao).
 */
async function interruptedIn(
  tx: Tx,
  context: StoreContext,
  job: AgentJob,
  at: Date,
  cause: { type: string; payload: Record<string, unknown>; error: string },
): Promise<AgentJob> {
  const cancelled = job.cancelRequested;
  const interruptions = cancelled ? job.interruptions : job.interruptions + 1;
  const exhausted = !cancelled && interruptions > job.maxInterruptions;
  const status = cancelled ? "cancelled" : exhausted ? "failed" : "queued";
  const error = cancelled ? null : exhausted ? `${TOO_MANY_INTERRUPTIONS} (limit ${job.maxInterruptions})` : cause.error;
  const attempts = status === "queued" ? Math.max(0, job.attempts - 1) : job.attempts;
  const finished = status === "queued" ? null : at;
  await tx.execute(
    sql`UPDATE agent_jobs SET status = ${status}, error = ${error}, attempts = ${attempts}, interruptions = ${interruptions},
        lease_until = NULL, available_at = ${at}, updated_at = ${at}, finished_at = ${finished}
      WHERE id = ${job.id}`,
  );
  const events: RecordEntry[] = [{ type: cause.type, payload: { ...cause.payload, attempt: job.attempts, interruptions } }];
  if (status !== "queued") events.push({ type: "run.finished", payload: { status, error } });
  await tx.execute(
    sql`UPDATE agent_runs SET status = ${status}, error = ${status === "failed" ? error : null},
        updated_at = ${at}, finished_at = ${finished}
      WHERE id = ${job.runId}`,
  );
  await appendInTransaction(tx, job.runId, sanitizeEntries(events), at);
  if (status !== "queued") {
    await promoteFinishedOnceOfRunIn(tx, job.runId, at);
    await refundFreeSlotIn(tx, context, job.runId, { status, error }, at);
  }
  return { ...job, status, error, attempts, interruptions, leaseUntil: null, availableAt: at, updatedAt: at, finishedAt: finished };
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
  const result = outcome.status === "succeeded" && outcome.result !== undefined ? sanitizeForRecord(outcome.result) : null;
  // O agente parou numa pergunta (ADR 0046): o job concluiu, a execucao nao acabou (sem `finished_at`).
  const awaiting = outcome.status === "succeeded" && outcome.awaitingUser === true && jobStatus === "succeeded";
  const runStatus = awaiting ? "awaiting_user" : jobStatus;
  const finished = jobStatus === "queued" || awaiting ? null : at;
  await tx.execute(
    sql`UPDATE agent_runs SET status = ${runStatus}, error = ${error},
        result = ${result === null ? null : sql.json(result)}, updated_at = ${at}, finished_at = ${finished}
      WHERE id = ${job.runId}`,
  );
  const event: RecordEntry = retry
    ? { type: "run.retry", payload: { attempt: job.attempts, error } }
    : { type: "run.finished", payload: { status: runStatus, error } };
  await appendInTransaction(tx, job.runId, [sanitizeEntry(event)], at);
}
