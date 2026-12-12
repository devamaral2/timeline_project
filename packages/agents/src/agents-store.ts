import { rowDecoder, sql, type SqliteDatabase } from "@repo/sqlite";
import { AgentsRepository } from "./agents-repository";
import { appendInTransaction, RunEventsRepository } from "./events-repository";
import { JobsRepository } from "./jobs-repository";
import type { AgentJob, AgentRun } from "./records";
import { RunsRepository } from "./runs-repository";
import { createStoreContext, type StoreContext, type StoreOptions } from "./store-context";
import { jobsTable, runsTable } from "./tables";

export interface EnqueueRunInput {
  userId: string;
  agentId?: string;
  /** O tipo da execucao; e tambem o tipo do job, que o worker escolhe por ele. */
  kind: string;
  /** O projeto logico do dominio. */
  projectId?: string;
  /** A entrada e os metadados da execucao: livre. */
  payload?: unknown;
  /** Uma execucao por usuario, tipo e chave: enfileirar de novo devolve a que ja existe. */
  dedupeKey?: string;
  /** Jobs com a mesma chave rodam um por vez, na ordem em que foram criados. */
  concurrencyKey?: string;
  maxAttempts?: number;
}

export interface EnqueuedRun {
  run: AgentRun;
  job: AgentJob;
  /** Falso: a chave de deduplicacao ja tinha uma execucao, e e ela que volta. */
  created: boolean;
}

const jobDecoder = rowDecoder(jobsTable.columns);
const runDecoder = rowDecoder(runsTable.columns);

/** O banco dos agentes: os quatro repositorios sobre um `SqliteDatabase` (o escritor unico do `agents.db`). */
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
  private readonly context: StoreContext;
  /** Quanto dura o lease de um claim e de cada heartbeat. */
  readonly leaseMs: number;

  constructor(readonly database: SqliteDatabase, options: StoreOptions = {}) {
    this.context = createStoreContext(database, options);
    this.leaseMs = this.context.leaseMs;
    this.agents = new AgentsRepository(this.context);
    this.runs = new RunsRepository(this.context);
    this.events = new RunEventsRepository(this.context);
    this.log = this.events;
    this.jobs = new JobsRepository(this.context);
  }

  /** Cria a execucao e o job que a roda numa transacao so; com `dedupeKey` repetida, devolve a que ja existe. */
  async enqueueRun(input: EnqueueRunInput): Promise<EnqueuedRun> {
    const { database, now, newId } = this.context;
    return database.transaction(async (tx) => {
      const at = now();
      if (input.dedupeKey !== undefined) {
        const existing = await tx.get(
          sql`SELECT ${jobsTable.select()} FROM agent_jobs
            WHERE user_id = ${input.userId} AND kind = ${input.kind} AND dedupe_key = ${input.dedupeKey}`,
          jobDecoder,
        );
        if (existing) {
          const run = await tx.get(
            sql`SELECT ${runsTable.select()} FROM agent_runs WHERE id = ${existing.runId}`,
            runDecoder,
          );
          if (!run) throw new Error(`Job ${existing.id} points to a missing run`);
          return { run, job: existing, created: false };
        }
      }
      const runId = newId();
      const jobId = newId();
      await tx.execute(
        runsTable.insert({
          id: runId,
          userId: input.userId,
          agentId: input.agentId ?? null,
          kind: input.kind,
          projectId: input.projectId ?? null,
          payload: input.payload ?? {},
          createdAt: at,
          updatedAt: at,
        }),
      );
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
      const run = await tx.get(sql`SELECT ${runsTable.select()} FROM agent_runs WHERE id = ${runId}`, runDecoder);
      const job = await tx.get(sql`SELECT ${jobsTable.select()} FROM agent_jobs WHERE id = ${jobId}`, jobDecoder);
      if (!run || !job) throw new Error("Run vanished after insert");
      return { run, job, created: true };
    });
  }
}
