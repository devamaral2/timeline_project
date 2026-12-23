import { maskSecrets, type RecordEntry, sanitizeEntries, sanitizeEntry, sanitizeForRecord } from "@repo/sanitizer";
import { jsonMerge, rowDecoder, sql, type SqlFragment, type Tx } from "@repo/sqlite";
import { RunDrivenByJobError } from "./errors";
import { appendInTransaction } from "./events-repository";
import { markOutsideReadIn, type RunOrigin, runOriginIn } from "./origin";
import type { AgentRun } from "./records";
import { findRunByExternalKeyIn, getRunIn, insertRun, isTerminal } from "./run-insert";
import type { StoreContext } from "./store-context";
import { runsTable, type RunStatus } from "./tables";
import { refundFreeSlotIn } from "./usage-repository";

const projection = runsTable.select();
const decoder = rowDecoder(runsTable.columns);

export interface RunListFilter {
  projectId?: string;
  agentId?: string;
  conversationId?: string;
  threadId?: string;
  kind?: string;
  limit?: number;
  /** `desc` (o padrao): a mais nova primeiro; `asc`: na ordem em que foram criadas. */
  order?: "asc" | "desc";
}

/** Uma execucao relatada de fora do worker: nao tem job, e quem a relata a mantem. */
export interface RecordRunInput {
  userId: string;
  kind: string;
  /** A identidade que o relator escolheu: gravar de novo a mesma (usuario, tipo, chave) devolve a que ja existe. */
  externalKey?: string;
  agentId?: string;
  projectId?: string;
  conversationId?: string;
  /** A thread em que a execucao entra; ver `NewRunRow.threadId` e `originRunId`. */
  threadId?: string;
  originRunId?: string;
  /** Ver `EnqueueRunInput.fallbackProjectId`. */
  fallbackProjectId?: string;
  /** `running` por padrao; uma execucao que so registra um fato nasce `succeeded`. */
  status?: RunStatus;
  phase?: string;
  payload?: unknown;
  meta?: Record<string, unknown>;
  result?: unknown;
  error?: string;
  startedAt?: Date;
  finishedAt?: Date;
}

export interface RecordedRun {
  run: AgentRun;
  /** Falso: a identidade externa ja tinha uma execucao, e e ela que volta, sem mudanca. */
  created: boolean;
}

export interface SettleRunInput {
  status: "succeeded" | "failed" | "cancelled";
  result?: unknown;
  error?: string;
  phase?: string;
  /** O ultimo instantaneo da execucao, gravado junto com o fim. */
  payload?: unknown;
  /** Mesclado aos metadados (`setMeta`). */
  meta?: Record<string, unknown>;
  /** O instante do fim, quando nao e agora (o varredor fecha no instante do ultimo relato). */
  finishedAt?: Date;
  /**
   * So fecha se a execucao continua sem sinal de vida desde este instante (`updated_at <=`): o varredor que listou as
   * paradas nao fecha a que relatou entre a lista e o fim. Sem isso o fim vale incondicional.
   */
  ifIdleSince?: Date;
}

export interface SettledRun {
  run: AgentRun;
  /** Falso: a execucao ja estava encerrada e nada mudou. */
  settled: boolean;
}

export interface IdleRunFilter {
  kind: string;
  /** As execucoes cujo ultimo sinal de vida (`updated_at`) e deste instante ou anterior. */
  idleSince: Date;
  /** So as da fase; o filtro e do SQL, para as de outra fase nao encherem a pagina (`limit`) e esconderem estas. */
  phase?: string;
  limit?: number;
}

export interface RunPatch {
  /** So `queued`, `running` e `awaiting_user`: o fim de uma execucao e o `settleRun`. */
  status?: "queued" | "running" | "awaiting_user";
  phase?: string | null;
  /** Troca a entrada inteira (o instantaneo do deploy e um upsert, nao um log). */
  payload?: unknown;
  /** Mescla as chaves de primeiro nivel nos metadados. */
  meta?: Record<string, unknown>;
}

export interface RunWriteOptions {
  /** So mexe na execucao deste usuario. */
  userId?: string;
  /** Escreve tambem numa execucao ja encerrada (o status dela nunca muda por aqui). */
  allowFinished?: boolean;
}

export interface RunWrite {
  run: AgentRun;
  /** Falso: a execucao esta encerrada e a escrita foi recusada (um relato atrasado nao a revive). */
  applied: boolean;
}

async function assertNoOpenJob(tx: Tx, runId: string): Promise<void> {
  const open = await tx.get(
    sql`SELECT 1 AS open FROM agent_jobs WHERE run_id = ${runId} AND status IN ('queued', 'running') LIMIT 1`,
  );
  if (open) throw new RunDrivenByJobError(runId);
}

export class RunsRepository {
  constructor(private readonly context: StoreContext) {}

  /** A execucao do usuario; com `userId` omitido, a de qualquer um (o worker, que ja tem o job na mao). */
  async get(id: string, userId?: string): Promise<AgentRun | undefined> {
    const owner = userId === undefined ? sql.empty : sql` AND user_id = ${userId}`;
    return this.context.database.get(sql`SELECT ${projection} FROM agent_runs WHERE id = ${id}${owner}`, decoder);
  }

  async list(userId: string, filter: RunListFilter = {}): Promise<AgentRun[]> {
    const where: SqlFragment[] = [sql`user_id = ${userId}`];
    if (filter.projectId !== undefined) where.push(sql`project_id = ${filter.projectId}`);
    if (filter.agentId !== undefined) where.push(sql`agent_id = ${filter.agentId}`);
    if (filter.conversationId !== undefined) where.push(sql`conversation_id = ${filter.conversationId}`);
    if (filter.threadId !== undefined) where.push(sql`thread_id = ${filter.threadId}`);
    if (filter.kind !== undefined) where.push(sql`kind = ${filter.kind}`);
    const order = filter.order === "asc" ? sql.raw("created_at, id") : sql.raw("created_at DESC, id DESC");
    return this.context.database.all(
      sql`SELECT ${projection} FROM agent_runs WHERE ${sql.join(where, " AND ")}
        ORDER BY ${order} LIMIT ${filter.limit ?? 50}`,
      decoder,
    );
  }

  /**
   * As execucoes abertas (`queued` ou `running`) do tipo, de qualquer usuario, sem sinal de vida desde `idleSince`, da
   * mais antiga para a mais nova: o que o varredor das execucoes relatadas fecha (nenhum job as conduz).
   */
  async listIdle(filter: IdleRunFilter): Promise<AgentRun[]> {
    return this.context.database.all(
      sql`SELECT ${projection} FROM agent_runs
        WHERE kind = ${filter.kind} AND status IN ('queued', 'running') AND updated_at <= ${filter.idleSince}${
          filter.phase === undefined ? sql.empty : sql` AND phase = ${filter.phase}`
        }
        ORDER BY updated_at, id LIMIT ${filter.limit ?? 200}`,
      decoder,
    );
  }

  /** A classe da execucao agora (ADR 0082): ver `runOriginIn`. `undefined`: nao existe, ou e de outro usuario. */
  async originOf(runId: string, userId?: string): Promise<RunOrigin | undefined> {
    return runOriginIn(this.context.database, runId, userId);
  }

  /**
   * A execucao leu algo de fora. Gravado antes de ela usar o que leu: uma queda depois disso nao o esquece. Sem posse de job:
   * marcar a mais nunca da poder a ninguem.
   */
  async markOutsideRead(runId: string): Promise<void> {
    await markOutsideReadIn(this.context.database, runId);
  }

  /** A execucao pela identidade que o relator escolheu. */
  async findByExternalKey(userId: string, kind: string, externalKey: string): Promise<AgentRun | undefined> {
    return findRunByExternalKeyIn(this.context.database, userId, kind, externalKey);
  }

  /**
   * Grava uma execucao relatada de fora, sem job. Com `externalKey`, e idempotente: repetir devolve a que existe, sem
   * mudar nada (quem quer mudar usa `update` ou `settle`). O log recebe `run.queued` e, se nasce encerrada, o fim.
   */
  async record(input: RecordRunInput): Promise<RecordedRun> {
    const { database, now, newId } = this.context;
    return database.transaction(async (tx) => {
      if (input.externalKey !== undefined) {
        const existing = await findRunByExternalKeyIn(tx, input.userId, input.kind, input.externalKey);
        if (existing) return { run: existing, created: false };
      }
      const at = now();
      const status = input.status ?? "running";
      const id = newId();
      await insertRun(tx, {
        ...input,
        id,
        status,
        at,
        startedAt: input.startedAt ?? (status === "queued" ? undefined : at),
        finishedAt: isTerminal(status) ? (input.finishedAt ?? at) : undefined,
      });
      const entries: RecordEntry[] = [{ type: "run.queued", payload: { kind: input.kind } }];
      if (isTerminal(status)) entries.push({ type: "run.finished", payload: { status, error: input.error ?? null } });
      await appendInTransaction(tx, id, sanitizeEntries(entries), at);
      const run = await getRunIn(tx, id);
      if (!run) throw new Error(`Run ${id} vanished after insert`);
      return { run, created: true };
    });
  }

  /**
   * Fecha uma execucao que nenhum job conduz, uma vez: a que ja esta encerrada nao muda (`settled: false`), e um
   * relato atrasado nao a revive. Recusa (`RunDrivenByJobError`) a que tem job aberto. O log recebe `run.finished`.
   */
  async settle(runId: string, input: SettleRunInput, options: { userId?: string } = {}): Promise<SettledRun | undefined> {
    const { database, now } = this.context;
    return database.transaction(async (tx) => {
      const owner = options.userId === undefined ? sql.empty : sql` AND user_id = ${options.userId}`;
      const current = await tx.get(sql`SELECT ${projection} FROM agent_runs WHERE id = ${runId}${owner}`, decoder);
      if (!current) return undefined;
      if (isTerminal(current.status)) return { run: current, settled: false };
      if (input.ifIdleSince !== undefined && current.updatedAt.getTime() > input.ifIdleSince.getTime()) {
        return { run: current, settled: false };
      }
      await assertNoOpenJob(tx, runId);

      const at = now();
      const finishedAt = input.finishedAt ?? at;
      const error = input.error == null ? null : maskSecrets(input.error);
      const assignments: SqlFragment[] = [
        sql`status = ${input.status}`,
        sql`error = ${error}`,
        sql`result = ${input.result === undefined ? null : sql.json(sanitizeForRecord(input.result))}`,
        sql`updated_at = ${at}`,
        sql`finished_at = ${finishedAt}`,
        sql`started_at = coalesce(started_at, ${finishedAt})`,
      ];
      if (input.phase !== undefined) assignments.push(sql`phase = ${input.phase}`);
      if (input.payload !== undefined) assignments.push(sql`payload = ${sql.json(input.payload)}`);
      if (input.meta !== undefined) assignments.push(sql`meta = ${jsonMerge(sql.raw("meta"), input.meta)}`);
      await tx.execute(sql`UPDATE agent_runs SET ${sql.join(assignments)} WHERE id = ${runId}`);
      await appendInTransaction(tx, runId, [sanitizeEntry({ type: "run.finished", payload: { status: input.status, error } })], at);
      // Quem fecha pelo silencio passa `ifIdleSince`: a falha e nossa.
      await refundFreeSlotIn(tx, this.context, runId, { status: input.status, error: input.error, exhausted: input.ifIdleSince !== undefined }, at);
      const run = await getRunIn(tx, runId);
      if (!run) throw new Error(`Run ${runId} vanished after settle`);
      return { run, settled: true };
    });
  }

  /**
   * Muda o estado de uma execucao ainda aberta (fase, entrada, metadados, `queued` <-> `running`). Qualquer escrita
   * conta como sinal de vida (`updated_at`). Numa encerrada nao faz nada (`applied: false`) sem `allowFinished`, e o
   * status dela nunca muda por aqui. `undefined`: nao existe, ou e de outro usuario.
   */
  async update(runId: string, patch: RunPatch, options: RunWriteOptions = {}): Promise<RunWrite | undefined> {
    const { database, now } = this.context;
    return database.transaction(async (tx) => {
      const owner = options.userId === undefined ? sql.empty : sql` AND user_id = ${options.userId}`;
      const current = await tx.get(sql`SELECT ${projection} FROM agent_runs WHERE id = ${runId}${owner}`, decoder);
      if (!current) return undefined;
      const finished = isTerminal(current.status);
      if (finished && options.allowFinished !== true) return { run: current, applied: false };
      if (patch.status !== undefined && !finished) await assertNoOpenJob(tx, runId);

      const at = now();
      const assignments: SqlFragment[] = [sql`updated_at = ${at}`];
      if (patch.status !== undefined && !finished) {
        assignments.push(sql`status = ${patch.status}`);
        if (patch.status === "running") assignments.push(sql`started_at = coalesce(started_at, ${at})`);
      }
      if (patch.phase !== undefined) assignments.push(sql`phase = ${patch.phase}`);
      if (patch.payload !== undefined) assignments.push(sql`payload = ${sql.json(patch.payload)}`);
      if (patch.meta !== undefined) assignments.push(sql`meta = ${jsonMerge(sql.raw("meta"), patch.meta)}`);
      await tx.execute(sql`UPDATE agent_runs SET ${sql.join(assignments)} WHERE id = ${runId}`);
      const run = await getRunIn(tx, runId);
      if (!run) throw new Error(`Run ${runId} vanished after update`);
      return { run, applied: true };
    });
  }

  /** Troca a entrada da execucao (o instantaneo do deploy e um upsert). */
  setPayload(runId: string, payload: unknown, options: RunWriteOptions = {}): Promise<RunWrite | undefined> {
    return this.update(runId, { payload }, options);
  }

  /** Mescla as chaves de primeiro nivel de `patch` nos metadados. */
  setMeta(runId: string, patch: Record<string, unknown>, options: RunWriteOptions = {}): Promise<RunWrite | undefined> {
    return this.update(runId, { meta: patch }, options);
  }

  setPhase(runId: string, phase: string | null, options: RunWriteOptions = {}): Promise<RunWrite | undefined> {
    return this.update(runId, { phase }, options);
  }
}
