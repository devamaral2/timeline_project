import type { RunOrigin } from "./origin";
import { maskSecrets, sanitizeEntry } from "@repo/sanitizer";
import { rowDecoder, sql, type Tx } from "@repo/sqlite";
import { QuestionAnsweredError } from "./errors";
import { appendInTransaction } from "./events-repository";
import { FOOD_GENERATION_RUN_KIND } from "./food-generation-run";
import { assertOpenRunSlotIn } from "./open-run-limit";
import type { AgentJob, AgentRun } from "./records";
import { findRunByExternalKeyIn, getRunIn, insertRun } from "./run-insert";
import type { StoreContext } from "./store-context";
import { jobsTable } from "./tables";
import { reserveUsageIn, type UsageReservation } from "./usage-repository";

export interface EnqueueRunInput {
  userId: string;
  agentId?: string;
  /** O tipo da execucao; e tambem o tipo do job, que o worker escolhe por ele. */
  kind: string;
  /** O projeto logico do dominio. */
  projectId?: string;
  /** O projeto padrao da pessoa, ja resolvido (o `AgentsStore` o resolve): so vale para a thread nova que nao tem projeto. */
  fallbackProjectId?: string;
  /** A conversa de que a execucao e um turno (ver `enqueueTurn`). */
  conversationId?: string;
  /** A thread em que a execucao entra (a da mesma pessoa): sem ela, a da conversa, a da execucao de origem, a rotina ou uma nova. */
  threadId?: string;
  /** A execucao que causou esta (o calculo do alimento que um turno criou): a nova entra na thread dela. */
  originRunId?: string;
  /** A classe com que a execucao nasce (ADR 0082): a instrucao da tarefa agendada escrita depois de ler algo de fora. */
  origin?: RunOrigin;
  /** A identidade externa da execucao: unica por usuario e tipo; enfileirar de novo devolve a que ja existe. */
  externalKey?: string;
  /** O estado fino inicial (`awaiting_transcription`...). */
  phase?: string;
  /** A entrada da execucao: livre. */
  payload?: unknown;
  /** Metadados livres da execucao. */
  meta?: Record<string, unknown>;
  /** Uma execucao por usuario, tipo e chave: enfileirar de novo devolve a que ja existe. */
  dedupeKey?: string;
  /** Jobs com a mesma chave rodam um por vez, na ordem em que foram criados. */
  concurrencyKey?: string;
  maxAttempts?: number;
  /** A execucao que o proprio sistema cria: nao e recusada pelo teto de execucoes abertas nem conta nele. */
  systemOwned?: boolean;
  /** O teto de interrupcoes de infraestrutura do job (padrao do banco: 10). */
  maxInterruptions?: number;
  /**
   * O pedido ao agente (spec #436): o registro de uso nasce junto com a execucao, e a que ja existe nao gasta outra vaga. No
   * gratis, sem vaga, `FreeLimitReachedError` e nada e criado.
   */
  usage?: UsageReservation;
  /**
   * A execucao cuja pergunta este turno da conversa responde (spec #509): conferida nesta transacao, depois da deduplicacao e
   * antes da vaga, para duas respostas ao mesmo tempo nao passarem as duas. A que nao espera mais e `QuestionAnsweredError`.
   */
  answers?: string;
  /** A execucao cujo pedido e este mesmo (a mensagem que e so o link de um video): o registro dela deixa de contar. */
  usageCovers?: string;
}

export interface EnqueuedRun {
  run: AgentRun;
  job: AgentJob;
  /** Falso: a chave de deduplicacao ja tinha uma execucao, e e ela que volta. */
  created: boolean;
}

const jobDecoder = rowDecoder(jobsTable.columns);

/** O que a execucao e o job levam do `EnqueueRunInput`, sem a decisao de duplicar. */
export async function enqueueInTransaction(tx: Tx, context: StoreContext, input: EnqueueRunInput): Promise<EnqueuedRun> {
  const at = context.now();
  const existing = await findExisting(tx, input);
  if (existing) return { ...existing, created: false };
  if (input.answers !== undefined && !(await awaitsAnswerIn(tx, input, input.answers))) throw new QuestionAnsweredError(input.answers);
  if (!input.systemOwned || input.kind === FOOD_GENERATION_RUN_KIND) await assertOpenRunSlotIn(tx, input.userId, input.kind);
  const runId = context.newId();
  const jobId = context.newId();
  if (input.usage) {
    await reserveUsageIn(tx, { runId, userId: input.userId, kind: input.kind, usage: input.usage, covers: input.usageCovers }, at);
  }
  await insertRun(tx, {
    id: runId,
    userId: input.userId,
    agentId: input.agentId,
    kind: input.kind,
    projectId: input.projectId,
    fallbackProjectId: input.fallbackProjectId,
    conversationId: input.conversationId,
    threadId: input.threadId,
    originRunId: input.originRunId,
    origin: input.origin,
    externalKey: input.externalKey,
    phase: input.phase,
    payload: input.payload,
    meta: input.meta,
    at,
  });
  await tx.execute(
    jobsTable.insert({
      id: jobId,
      runId,
      userId: input.userId,
      kind: input.kind,
      payload: { runId },
      dedupeKey: input.dedupeKey ?? null,
      concurrencyKey: input.concurrencyKey ?? null,
      systemOwned: input.systemOwned ?? false,
      maxAttempts: input.maxAttempts,
      maxInterruptions: input.maxInterruptions,
      availableAt: at,
      createdAt: at,
      updatedAt: at,
    }),
  );
  await appendInTransaction(tx, runId, [sanitizeEntry({ type: "run.queued", payload: { kind: input.kind } })], at);
  const run = await getRunIn(tx, runId);
  const job = await tx.get(sql`SELECT ${jobsTable.select()} FROM agent_jobs WHERE id = ${jobId}`, jobDecoder);
  if (!run || !job) throw new Error("Run vanished after insert");
  return { run, job, created: true };
}

/**
 * A execucao que nasce recusada, na mesma transacao: falhada, com o motivo, e o job fora da fila. Nenhum worker a pega; o
 * registro de quem pediu e a propria execucao.
 */
export async function refuseInTransaction(tx: Tx, { run, job }: EnqueuedRun, reason: string, at: Date): Promise<EnqueuedRun> {
  const error = maskSecrets(reason);
  await tx.execute(sql`UPDATE agent_jobs SET status = 'failed', error = ${error}, updated_at = ${at}, finished_at = ${at} WHERE id = ${job.id}`);
  await tx.execute(sql`UPDATE agent_runs SET status = 'failed', error = ${error}, updated_at = ${at}, finished_at = ${at} WHERE id = ${run.id}`);
  await appendInTransaction(tx, run.id, [sanitizeEntry({ type: "run.finished", payload: { status: "failed", error } })], at);
  return {
    run: { ...run, status: "failed", error, updatedAt: at, finishedAt: at },
    job: { ...job, status: "failed", error, updatedAt: at, finishedAt: at },
    created: true,
  };
}

/**
 * A pergunta espera uma resposta: a execucao ainda em `awaiting_user` ou, ja fechada por um turno que veio depois (ADR 0046),
 * quando nenhum turno depois dela respondeu, ou seja, todos falharam ou foram cancelados (o pedido de cancelamento ja vale).
 */
async function awaitsAnswerIn(tx: Tx, input: EnqueueRunInput, runId: string): Promise<boolean> {
  const found = await tx.get(
    sql`SELECT q.id AS "id" FROM agent_runs q
      WHERE q.id = ${runId} AND q.user_id = ${input.userId} AND q.conversation_id = ${input.conversationId ?? null}
        AND (q.status = 'awaiting_user' OR (q.status = 'succeeded' AND NOT EXISTS (
          SELECT 1 FROM agent_runs later
          WHERE later.conversation_id = q.conversation_id AND later.user_id = q.user_id AND later.kind = q.kind AND later.id > q.id
            AND later.status NOT IN ('failed', 'cancelled')
            AND NOT EXISTS (SELECT 1 FROM agent_jobs j WHERE j.run_id = later.id AND j.cancel_requested = 1))))`,
    rowDecoder({ id: jobsTable.columns.id }),
  );
  return found !== undefined;
}

async function findExisting(tx: Tx, input: EnqueueRunInput): Promise<{ run: AgentRun; job: AgentJob } | undefined> {
  if (input.dedupeKey !== undefined) {
    const job = await tx.get(
      sql`SELECT ${jobsTable.select()} FROM agent_jobs
        WHERE user_id = ${input.userId} AND kind = ${input.kind} AND dedupe_key = ${input.dedupeKey}`,
      jobDecoder,
    );
    if (job) {
      const run = await getRunIn(tx, job.runId);
      if (!run) throw new Error(`Job ${job.id} points to a missing run`);
      return { run, job };
    }
  }
  if (input.externalKey !== undefined) {
    const run = await findRunByExternalKeyIn(tx, input.userId, input.kind, input.externalKey);
    if (run) {
      const job = await tx.get(
        sql`SELECT ${jobsTable.select()} FROM agent_jobs WHERE run_id = ${run.id} ORDER BY id DESC LIMIT 1`,
        jobDecoder,
      );
      if (!job) throw new Error(`Run ${run.id} has the external key ${input.externalKey} but no job (it was recorded, not enqueued)`);
      return { run, job };
    }
  }
  return undefined;
}

