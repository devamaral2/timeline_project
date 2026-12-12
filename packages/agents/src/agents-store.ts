import { rowDecoder, sql, type SqliteDatabase, type Tx } from "@repo/sqlite";
import { AgentsRepository } from "./agents-repository";
import { ConversationsRepository } from "./conversations-repository";
import { ConversationNotFoundError } from "./errors";
import { appendInTransaction, RunEventsRepository } from "./events-repository";
import { JobsRepository } from "./jobs-repository";
import type { AgentJob, AgentRun } from "./records";
import { RunLogsRepository } from "./run-logs-repository";
import { findRunByExternalKeyIn, getRunIn, insertRun } from "./run-insert";
import {
  type RecordedRun,
  type RecordRunInput,
  RunsRepository,
  type SettledRun,
  type SettleRunInput,
} from "./runs-repository";
import { createStoreContext, type StoreContext, type StoreOptions } from "./store-context";
import { conversationsTable, jobsTable } from "./tables";

/** O tipo da execucao de um turno de conversa. */
export const DEFAULT_TURN_KIND = "chat-turn";

export interface EnqueueRunInput {
  userId: string;
  agentId?: string;
  /** O tipo da execucao; e tambem o tipo do job, que o worker escolhe por ele. */
  kind: string;
  /** O projeto logico do dominio. */
  projectId?: string;
  /** A conversa de que a execucao e um turno (ver `enqueueTurn`). */
  conversationId?: string;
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
}

/** Um turno da conversa: a execucao que o worker roda. */
export interface EnqueueTurnInput {
  userId: string;
  /**
   * A identidade do turno (o `clientMessageId` do cliente): unica por usuario e tipo; mandar de novo o mesmo turno
   * devolve a execucao que ja existe, e nao um segundo turno.
   */
  turnId: string;
  /** O tipo do turno (e do job): `chat-turn` por padrao. */
  kind?: string;
  agentId?: string;
  payload?: unknown;
  meta?: Record<string, unknown>;
  maxAttempts?: number;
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
  const runId = context.newId();
  const jobId = context.newId();
  await insertRun(tx, {
    id: runId,
    userId: input.userId,
    agentId: input.agentId,
    kind: input.kind,
    projectId: input.projectId,
    conversationId: input.conversationId,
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
      maxAttempts: input.maxAttempts,
      availableAt: at,
      createdAt: at,
      updatedAt: at,
    }),
  );
  await appendInTransaction(tx, runId, [{ type: "run.queued", payload: { kind: input.kind } }], at);
  const run = await getRunIn(tx, runId);
  const job = await tx.get(sql`SELECT ${jobsTable.select()} FROM agent_jobs WHERE id = ${jobId}`, jobDecoder);
  if (!run || !job) throw new Error("Run vanished after insert");
  return { run, job, created: true };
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

/** O banco dos agentes: os repositorios sobre um `SqliteDatabase` (o escritor unico do `agents.db`). */
export class AgentsStore {
  readonly agents: AgentsRepository;
  readonly runs: RunsRepository;
  readonly events: RunEventsRepository;
  /**
   * O mesmo log da execucao com o nome neutro que quem esta fora de `packages/agents` usa: a API e os contratos dizem
   * "atualizacao", e a palavra do log fica so aqui dentro.
   */
  readonly log: RunEventsRepository;
  readonly jobs: JobsRepository;
  readonly conversations: ConversationsRepository;
  /** O log por fluxo de bytes (o das etapas do deploy), distinto do log de atualizacoes (`log`). */
  readonly runLogs: RunLogsRepository;
  private readonly context: StoreContext;
  /** Quanto dura o lease de um claim e de cada heartbeat. */
  readonly leaseMs: number;
  /** De quanto em quanto tempo o worker olha o pedido de cancelamento dos jobs que roda (independe do lease). */
  readonly cancelPollMs: number;

  constructor(readonly database: SqliteDatabase, options: StoreOptions = {}) {
    this.context = createStoreContext(database, options);
    this.leaseMs = this.context.leaseMs;
    this.cancelPollMs = this.context.cancelPollMs;
    this.agents = new AgentsRepository(this.context);
    this.runs = new RunsRepository(this.context);
    this.events = new RunEventsRepository(this.context);
    this.log = this.events;
    this.jobs = new JobsRepository(this.context);
    this.conversations = new ConversationsRepository(this.context);
    this.runLogs = new RunLogsRepository(this.context);
  }

  /**
   * Cria a execucao e o job que a roda numa transacao so; com `dedupeKey` ou `externalKey` repetida, devolve a que ja
   * existe.
   */
  async enqueueRun(input: EnqueueRunInput): Promise<EnqueuedRun> {
    return this.database.transaction((tx) => enqueueInTransaction(tx, this.context, input));
  }

  /**
   * Enfileira um turno da conversa: uma execucao (`kind` `chat-turn`) com o projeto da conversa, `concurrency_key` =
   * id da conversa (os turnos dela rodam um por vez, na ordem) e `dedupe_key` = `turnId`. Toca a conversa. A conversa
   * que nao existe ou e de outro usuario e `ConversationNotFoundError`.
   */
  async enqueueTurn(conversationId: string, input: EnqueueTurnInput): Promise<EnqueuedRun> {
    const { now } = this.context;
    return this.database.transaction(async (tx) => {
      const conversation = await tx.get(
        sql`SELECT project_id AS "projectId" FROM agent_conversations WHERE id = ${conversationId} AND user_id = ${input.userId}`,
        rowDecoder({ projectId: conversationsTable.columns.projectId }),
      );
      if (!conversation) throw new ConversationNotFoundError(conversationId);
      const enqueued = await enqueueInTransaction(tx, this.context, {
        userId: input.userId,
        kind: input.kind ?? DEFAULT_TURN_KIND,
        agentId: input.agentId,
        projectId: conversation.projectId ?? undefined,
        conversationId,
        payload: input.payload,
        meta: input.meta,
        dedupeKey: input.turnId,
        concurrencyKey: conversationId,
        maxAttempts: input.maxAttempts,
      });
      if (enqueued.created) {
        await tx.execute(sql`UPDATE agent_conversations SET updated_at = ${now()} WHERE id = ${conversationId}`);
      }
      return enqueued;
    });
  }

  /** Grava uma execucao relatada de fora, sem job; idempotente por `externalKey` (ver `RunsRepository.record`). */
  recordRun(input: RecordRunInput): Promise<RecordedRun> {
    return this.runs.record(input);
  }

  /** Fecha uma execucao sem job, uma vez (ver `RunsRepository.settle`). */
  settleRun(runId: string, input: SettleRunInput, options: { userId?: string } = {}): Promise<SettledRun | undefined> {
    return this.runs.settle(runId, input, options);
  }
}
