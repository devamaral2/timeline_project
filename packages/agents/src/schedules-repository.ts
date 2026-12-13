import { c, jsonMerge, rowDecoder, sql, type SqlExecutor, type SqlFragment, type Tx } from "@repo/sqlite";
import { deleteAgentIn } from "./agents-repository";
import { type EnqueuedRun, enqueueInTransaction } from "./enqueue";
import { RunCancelledError } from "./errors";
import { assertFence } from "./events-repository";
import type { Agent, AgentRun, AgentSchedule, JobFence } from "./records";
import type { StoreContext } from "./store-context";
import { agentsTable, runsTable, schedulesTable } from "./tables";

const runDecoder = rowDecoder(runsTable.columns);
const agentDecoder = rowDecoder(agentsTable.columns);

const projection = schedulesTable.select();
const decoder = rowDecoder(schedulesTable.columns);

/** O tipo da execucao de uma tarefa agendada (e do job): uma por vez que o agendamento roda. */
export const SCHEDULED_RUN_KIND = "scheduled-run";

/** Uma execucao encerrada com falha que o agendamento ainda nao viu (ver `SchedulesRepository.unsettled`). */
export interface UnsettledExecution {
  schedule: AgentSchedule;
  run: AgentRun;
}

export type ExecutionTrigger = "schedule" | "retry" | "manual";

export interface NewSchedule {
  userId: string;
  /** O agente ja existente, ou o agente a criar junto (nome e `config`, onde mora a instrucao). */
  agentId?: string;
  agent?: { name: string; config?: unknown };
  /** O projeto logico do dominio. */
  projectId?: string;
  /** O agendamento, como o `@repo/timeline` o entende: livre para este pacote. */
  schedule: unknown;
  /** O proximo instante devido; nulo: nenhum (a de uma vez ja disparada, ou ainda nao calculado). */
  nextRunAt?: Date | null;
  enabled?: boolean;
  meta?: Record<string, unknown>;
}

export interface SchedulePatch {
  schedule?: unknown;
  projectId?: string | null;
  nextRunAt?: Date | null;
  enabled?: boolean;
  /** A nova tentativa pendente e o numero dela; `retryAt: null` a cancela. */
  retryAt?: Date | null;
  attempt?: number;
  /** Mescla as chaves de primeiro nivel nos metadados. */
  meta?: Record<string, unknown>;
}

export interface ClaimDueOptions {
  /**
   * O proximo instante depois de `now` (nulo: nao ha mais). E do `@repo/timeline`, que sabe fuso e horario de verao; o
   * claim o chama dentro da transacao, uma vez por tarefa pega, com o agendamento como estava.
   */
  advance: (schedule: AgentSchedule, now: Date) => Date | null;
  /** Quantas tarefas no maximo (10 por padrao). */
  limit?: number;
  /** O relogio do claim; o do store por padrao. */
  now?: Date;
  /** Acrescentado a entrada da execucao. */
  payload?: Record<string, unknown>;
  maxAttempts?: number;
}

export interface ClaimedExecution extends EnqueuedRun {
  /** O agendamento depois do claim (proximo instante avancado, tentativa pendente consumida). */
  schedule: AgentSchedule;
  trigger: Exclude<ExecutionTrigger, "manual">;
}

export type StartExecutionResult =
  | ({ outcome: "started"; schedule: AgentSchedule } & EnqueuedRun)
  /** Ja ha uma execucao aberta (`queued` ou `running`): e ela que volta. */
  | { outcome: "open"; run: AgentRun }
  | { outcome: "not_found" };

export interface StartExecutionOptions {
  now?: Date;
  payload?: Record<string, unknown>;
  maxAttempts?: number;
  /**
   * O teto de tarefas agendadas ativas da pessoa. Com ele, o "Executar agora" numa de uma vez ja encerrada, com o teto
   * cheio, roda mas nao ganha nova tentativa (`run.meta.noRetry`): a nova tentativa a devolveria a espera alem do teto.
   */
  maxActive?: number;
}

/** O que `createLimited` acrescenta ao `NewSchedule`: o teto, a origem que a torna idempotente e a posse do turno. */
export interface NewLimitedSchedule extends NewSchedule {
  /** Quantas tarefas agendadas ativas a pessoa pode ter; a que passaria disso e recusada (`limit`). */
  maxActive: number;
  /**
   * A origem de quem pediu (a chave do turno e da chamada da ferramenta): a mesma origem devolve a tarefa que ela ja
   * criou, mesmo com o teto cheio. Unica por usuario.
   */
  createdFrom?: string;
  /** O turno que cria: so grava se o worker ainda tem o job e o cancelamento nao foi pedido, na mesma transacao. */
  guard?: { runId: string; fence: JobFence };
}

export type CreateLimitedResult =
  | { outcome: "created" | "existing"; schedule: AgentSchedule }
  | { outcome: "limit" };

/** O que se muda numa tarefa agendada de uma vez (`SchedulesRepository.edit`); o que falta fica como esta gravado. */
export interface ScheduleEdit {
  name?: string;
  instruction?: string;
  /** `null` tira o projeto. */
  projectId?: string | null;
  /** Um agendamento novo: o proximo instante vem calculado de quem chama (e do `@repo/timeline`). */
  reschedule?: { schedule: unknown; nextRunAt: Date | null };
}

export type EditScheduleResult = "updated" | "not_found" | "limit";

/** A tarefa agendada com o que o estado dela precisa: o agente, a execucao aberta e a ultima. */
export interface ScheduledState {
  agent: Agent;
  schedule: AgentSchedule;
  open: AgentRun | null;
  last: AgentRun | null;
  /** A de uma unica vez que ja rodou, terminou e nao tem mais nada a esperar: nao conta entre as ativas. */
  finished: boolean;
}

/**
 * A de uma unica vez que acabou: modo `once` (a unica coisa do agendamento que este pacote le), sem proximo instante nem nova
 * tentativa, ja com uma execucao, nenhuma aberta e a ultima nao e uma falha que o varredor ainda nao assentou (ela pode
 * ganhar nova tentativa). E a mesma regra do SQL de `activeCount`.
 */
export function isScheduleFinished(schedule: AgentSchedule, open: AgentRun | null, last: AgentRun | null): boolean {
  const mode = (schedule.schedule as { mode?: unknown } | null)?.mode;
  if (mode !== "once" || schedule.nextRunAt !== null || schedule.retryAt !== null || schedule.lastRunId === null || open) return false;
  return !(last?.status === "failed" && schedule.meta.settledRunId !== last.id);
}

/** A condicao "esta tarefa tem uma execucao aberta", do lado de uma linha `s` de `agent_schedules`. */
const hasOpenExecution = sql`EXISTS (SELECT 1 FROM agent_runs r WHERE r.agent_id = s.agent_id AND r.kind = ${SCHEDULED_RUN_KIND}
  AND r.status IN ('queued', 'running'))`;

/** `isScheduleFinished` em SQL, do lado de uma linha `s` de `agent_schedules`. */
const FINISHED = sql`(json_extract(s.schedule, '$.mode') = 'once' AND s.next_run_at IS NULL AND s.retry_at IS NULL
  AND s.last_run_id IS NOT NULL AND NOT ${hasOpenExecution}
  AND NOT EXISTS (SELECT 1 FROM agent_runs l WHERE l.id = s.last_run_id AND l.status = 'failed'
    AND coalesce(json_extract(s.meta, '$.settledRunId'), '') <> l.id))`;

async function activeCountIn(executor: SqlExecutor, userId: string, except?: string): Promise<number> {
  const row = await executor.get(
    sql`SELECT count(*) AS total FROM agent_schedules s
      WHERE s.user_id = ${userId} AND s.agent_id <> ${except ?? ""} AND NOT ${FINISHED}`,
    rowDecoder({ total: c.integer }),
  );
  return row?.total ?? 0;
}

async function openExecutionIn(executor: SqlExecutor, agentId: string): Promise<AgentRun | undefined> {
  return executor.get(
    sql`SELECT ${runsTable.select()} FROM agent_runs
      WHERE agent_id = ${agentId} AND kind = ${SCHEDULED_RUN_KIND} AND status IN ('queued', 'running')
      ORDER BY created_at DESC, id DESC LIMIT 1`,
    runDecoder,
  );
}

/**
 * As tarefas agendadas (ADR 0036): o agente (nome e instrucao) mais a linha de agendamento. O horario mora aqui, nao
 * na fila: criar a execucao e avancar o proximo instante sao uma transacao so, horarios perdidos viram uma execucao, e
 * ha no maximo uma execucao aberta por tarefa. Quem calcula os instantes e o `@repo/timeline`, injetado em `claimDue`.
 */
export class SchedulesRepository {
  constructor(private readonly context: StoreContext) {}

  async create(input: NewSchedule): Promise<AgentSchedule> {
    const projectId = input.projectId ?? (await this.context.defaultProject?.(input.userId));
    return this.context.database.transaction((tx) => this.insert(tx, { ...input, projectId }));
  }

  /**
   * Cria a tarefa agendada se a pessoa tem menos de `maxActive` ativas, numa transacao so: conta e grava juntos, dois
   * pedidos ao mesmo tempo nao passam do teto. A mesma `createdFrom` devolve a que ja criou (`existing`), tambem com o
   * teto cheio. Com `guard`, quem cria e um turno: sem a posse do job, `LeaseLostError`; com o cancelamento pedido,
   * `RunCancelledError`, e nada e gravado.
   */
  async createLimited(rawInput: NewLimitedSchedule): Promise<CreateLimitedResult> {
    const { database, now } = this.context;
    // A tarefa agendada (a rotina) nasce com um projeto: o dado ou o padrao da pessoa.
    const input = { ...rawInput, projectId: rawInput.projectId ?? (await this.context.defaultProject?.(rawInput.userId)) };
    return database.transaction(async (tx) => {
      if (input.guard) {
        await assertFence(tx, input.guard.fence, input.guard.runId, now());
        const asked = await tx.get(sql`SELECT 1 AS asked FROM agent_jobs WHERE id = ${input.guard.fence.jobId} AND cancel_requested = 1`);
        if (asked) throw new RunCancelledError();
      }
      if (input.createdFrom !== undefined) {
        const existing = await tx.get(
          sql`SELECT ${projection} FROM agent_schedules WHERE user_id = ${input.userId} AND json_extract(meta, '$.createdFrom') = ${input.createdFrom}`,
          decoder,
        );
        if (existing) return { outcome: "existing", schedule: existing };
      }
      if ((await activeCountIn(tx, input.userId)) >= input.maxActive) return { outcome: "limit" };
      const meta = input.createdFrom === undefined ? input.meta : { ...input.meta, createdFrom: input.createdFrom };
      return { outcome: "created", schedule: await this.insert(tx, { ...input, meta }) };
    });
  }

  /** Quantas tarefas agendadas a pessoa tem ativas (as de uma vez que acabaram nao contam). */
  async activeCount(userId: string): Promise<number> {
    return activeCountIn(this.context.database, userId);
  }

  /** As tarefas agendadas do usuario (ou so a de `agentId`) com o agente, a execucao aberta e a ultima, da mais antiga a mais nova. */
  async states(userId: string, agentId?: string): Promise<ScheduledState[]> {
    const { database } = this.context;
    const schedules = await database.all(
      sql`SELECT ${projection} FROM agent_schedules WHERE user_id = ${userId} ${agentId === undefined ? sql.empty : sql`AND agent_id = ${agentId}`}
        ORDER BY created_at, agent_id`,
      decoder,
    );
    const states: ScheduledState[] = [];
    for (const schedule of schedules) {
      const agent = await database.get(sql`SELECT ${agentsTable.select()} FROM agents WHERE id = ${schedule.agentId}`, agentDecoder);
      if (!agent) continue;
      const open = (await openExecutionIn(database, schedule.agentId)) ?? null;
      const last = schedule.lastRunId
        ? ((await database.get(sql`SELECT ${runsTable.select()} FROM agent_runs WHERE id = ${schedule.lastRunId}`, runDecoder)) ?? null)
        : null;
      states.push({ agent, schedule, open, last, finished: isScheduleFinished(schedule, open, last) });
    }
    return states;
  }

  /**
   * Edita a tarefa numa transacao so: nome, instrucao (em `agents.config`), projeto e, se vier, o agendamento novo. Um
   * agendamento novo calcula o proximo instante de novo (quem chama o trouxe), abandona a nova tentativa pendente e tira o
   * direito a ela da execucao aberta (`meta.noRetryRunId`: a instrucao de agora rodaria fora do horario novo). A de uma vez
   * que tinha acabado volta a esperar, e entao precisa de vaga entre as `maxActive`.
   */
  async edit(agentId: string, userId: string, edit: ScheduleEdit, options: { maxActive: number }): Promise<EditScheduleResult> {
    const { database, now } = this.context;
    return database.transaction(async (tx) => {
      const [state] = await this.statesIn(tx, userId, agentId);
      if (!state) return "not_found";
      // A de uma vez que acabou, ou a que so roda por um "Executar agora" alem do teto, ocuparia uma vaga com o horario novo.
      const needsSlot = state.finished || state.open?.meta.overLimit === true;
      if (edit.reschedule && needsSlot && (await activeCountIn(tx, userId, agentId)) >= options.maxActive) return "limit";
      const at = now();
      if (edit.name !== undefined || edit.instruction !== undefined) {
        const config = { ...((state.agent.config as Record<string, unknown> | null) ?? {}) };
        if (edit.instruction !== undefined) config.instruction = edit.instruction;
        await tx.execute(
          sql`UPDATE agents SET name = ${edit.name ?? state.agent.name}, config = ${sql.json(config)}, updated_at = ${at} WHERE id = ${agentId}`,
        );
      }
      const assignments = [sql`updated_at = ${at}`];
      if (edit.projectId !== undefined) assignments.push(sql`project_id = ${edit.projectId}`);
      if (edit.reschedule) {
        assignments.push(
          sql`schedule = ${sql.json(edit.reschedule.schedule)}`,
          sql`next_run_at = ${edit.reschedule.nextRunAt}`,
          sql`retry_at = NULL`,
          sql`attempt = 0`,
        );
        if (state.open) assignments.push(sql`meta = ${jsonMerge(sql.raw("meta"), { noRetryRunId: state.open.id })}`);
      }
      await tx.execute(sql`UPDATE agent_schedules SET ${sql.join(assignments)} WHERE agent_id = ${agentId}`);
      // A rotina espelha o nome e o projeto da tarefa (a thread de mesmo id).
      if (edit.name !== undefined) await tx.execute(sql`UPDATE agent_threads SET title = ${edit.name}, updated_at = ${at} WHERE id = ${agentId} AND user_id = ${userId}`);
      if (typeof edit.projectId === "string") {
        await tx.execute(sql`UPDATE agent_threads SET project_id = ${edit.projectId}, updated_at = ${at} WHERE id = ${agentId} AND user_id = ${userId}`);
      }
      return "updated";
    });
  }

  /**
   * Exclui a tarefa: cancela a execucao aberta, apaga o agente (o agendamento vai por cascata) e as execucoes que ja
   * acabaram. A que um worker ainda roda fica, sem agente, ate ele ver o cancelamento. `false`: nao existe, ou e de outro.
   */
  async remove(agentId: string, userId: string): Promise<boolean> {
    const { database, now } = this.context;
    return database.transaction(async (tx) => {
      const scheduled = await tx.get(sql`SELECT 1 AS scheduled FROM agent_schedules WHERE agent_id = ${agentId} AND user_id = ${userId}`);
      if (!scheduled) return false;
      return deleteAgentIn(tx, agentId, userId, now(), { runs: "remove" });
    });
  }

  async get(agentId: string, userId: string): Promise<AgentSchedule | undefined> {
    return this.context.database.get(
      sql`SELECT ${projection} FROM agent_schedules WHERE agent_id = ${agentId} AND user_id = ${userId}`,
      decoder,
    );
  }

  async list(userId: string): Promise<AgentSchedule[]> {
    return this.context.database.all(
      sql`SELECT ${projection} FROM agent_schedules WHERE user_id = ${userId} ORDER BY created_at, agent_id`,
      decoder,
    );
  }

  /** `undefined`: nao existe, ou e de outro usuario. */
  async update(agentId: string, userId: string, patch: SchedulePatch): Promise<AgentSchedule | undefined> {
    const { database, now } = this.context;
    return database.transaction(async (tx) => {
      const assignments: SqlFragment[] = [sql`updated_at = ${now()}`];
      if (patch.schedule !== undefined) assignments.push(sql`schedule = ${sql.json(patch.schedule)}`);
      if (patch.projectId !== undefined) assignments.push(sql`project_id = ${patch.projectId}`);
      if (patch.nextRunAt !== undefined) assignments.push(sql`next_run_at = ${patch.nextRunAt}`);
      if (patch.enabled !== undefined) assignments.push(sql`enabled = ${patch.enabled}`);
      // Religar a tarefa desligada tira a nova tentativa que ela esperava: ela ja nao vale (a menos que venha outra junto).
      if (patch.enabled === true && patch.retryAt === undefined) assignments.push(sql`retry_at = NULL`, sql`attempt = 0`);
      if (patch.retryAt !== undefined) assignments.push(sql`retry_at = ${patch.retryAt}`);
      if (patch.attempt !== undefined) assignments.push(sql`attempt = ${patch.attempt}`);
      if (patch.meta !== undefined) assignments.push(sql`meta = ${jsonMerge(sql.raw("meta"), patch.meta)}`);
      await tx.execute(sql`UPDATE agent_schedules SET ${sql.join(assignments)} WHERE agent_id = ${agentId} AND user_id = ${userId}`);
      return tx.get(sql`SELECT ${projection} FROM agent_schedules WHERE agent_id = ${agentId} AND user_id = ${userId}`, decoder);
    });
  }

  /** A execucao aberta da tarefa (`queued` ou `running`), se ha. */
  async openExecution(agentId: string): Promise<AgentRun | undefined> {
    return openExecutionIn(this.context.database, agentId);
  }

  /**
   * Pega as tarefas vencidas (`next_run_at` ou `retry_at` <= agora), ligadas e sem execucao aberta, e para cada uma, na
   * mesma transacao: cria a execucao (e o job), a liga ao agendamento (`last_run_id`) e avanca o proximo instante. O
   * horario marcado vence a nova tentativa pendente e conta como a primeira; so a tentativa vencida roda como `retry`
   * (e nao mexe no proximo horario). Com uma execucao aberta nada e criado e o instante fica vencido: roda uma vez, no
   * claim seguinte ao fim dela. Dois claims ao mesmo tempo nao pegam a mesma tarefa (o escritor unico os serializa).
   */
  async claimDue(options: ClaimDueOptions): Promise<ClaimedExecution[]> {
    const { database, now: clock } = this.context;
    return database.transaction(async (tx) => {
      const now = options.now ?? clock();
      const due = await tx.all(
        sql`SELECT ${schedulesTable.select("s")} FROM agent_schedules s
          WHERE s.enabled = 1
            AND ((s.next_run_at IS NOT NULL AND s.next_run_at <= ${now}) OR (s.retry_at IS NOT NULL AND s.retry_at <= ${now}))
            AND NOT ${hasOpenExecution}
          ORDER BY min(coalesce(s.next_run_at, s.retry_at), coalesce(s.retry_at, s.next_run_at)), s.agent_id
          LIMIT ${options.limit ?? 10}`,
        decoder,
      );
      const claimed: ClaimedExecution[] = [];
      for (const schedule of due) {
        const scheduledDue = schedule.nextRunAt !== null && schedule.nextRunAt <= now;
        const trigger = scheduledDue ? "schedule" : "retry";
        const instant = (scheduledDue ? schedule.nextRunAt : schedule.retryAt) as Date;
        const attempt = scheduledDue ? 1 : Math.max(schedule.attempt, 1);
        const enqueued = await this.enqueue(tx, schedule, { trigger, scheduledFor: instant, attempt }, now, options);
        const next = scheduledDue ? options.advance(schedule, now) : schedule.nextRunAt;
        await tx.execute(
          sql`UPDATE agent_schedules SET next_run_at = ${next}, retry_at = NULL, attempt = 0, last_run_id = ${enqueued.run.id},
              last_run_at = ${now}, updated_at = ${now} WHERE agent_id = ${schedule.agentId}`,
        );
        claimed.push({ ...enqueued, schedule: await this.require(tx, schedule.agentId), trigger });
      }
      return claimed;
    });
  }

  /**
   * "Executar agora": cria a execucao sem tocar no proximo horario. Com uma aberta, devolve `open` e nada e criado. Toma
   * o lugar da nova tentativa pendente.
   */
  async startExecution(agentId: string, userId: string, options: StartExecutionOptions = {}): Promise<StartExecutionResult> {
    const { database, now: clock } = this.context;
    return database.transaction(async (tx) => {
      const now = options.now ?? clock();
      const schedule = await tx.get(
        sql`SELECT ${schedulesTable.select("s")} FROM agent_schedules s WHERE s.agent_id = ${agentId} AND s.user_id = ${userId}`,
        decoder,
      );
      if (!schedule) return { outcome: "not_found" };
      const open = await openExecutionIn(tx, agentId);
      if (open) return { outcome: "open", run: open };
      let meta: Record<string, unknown> | undefined;
      if (options.maxActive !== undefined) {
        const [state] = await this.statesIn(tx, userId, agentId);
        if (state?.finished && (await activeCountIn(tx, userId)) >= options.maxActive) meta = { noRetry: true, overLimit: true };
      }
      const enqueued = await this.enqueue(tx, schedule, { trigger: "manual", scheduledFor: null, attempt: 1 }, now, { ...options, meta });
      await tx.execute(
        sql`UPDATE agent_schedules SET retry_at = NULL, attempt = 0, last_run_id = ${enqueued.run.id}, last_run_at = ${now},
            updated_at = ${now} WHERE agent_id = ${agentId}`,
      );
      return { outcome: "started", ...enqueued, schedule: await this.require(tx, agentId) };
    });
  }

  /**
   * As tarefas cuja ultima execucao terminou com falha (`failed`) e que o agendamento ainda nao assentou: sem nova tentativa
   * pendente e sem `meta.settledRunId` igual a ela. E o que o varredor olha para decidir a nova tentativa (a que foi
   * cancelada ou deu certo nao tem o que decidir). De qualquer usuario, e tambem do agendamento desligado.
   */
  async unsettled(limit = 50): Promise<UnsettledExecution[]> {
    const { database } = this.context;
    const schedules = await database.all(
      sql`SELECT ${schedulesTable.select("s")} FROM agent_schedules s
        JOIN agent_runs r ON r.id = s.last_run_id
        WHERE r.status = 'failed' AND s.retry_at IS NULL
          AND coalesce(json_extract(s.meta, '$.settledRunId'), '') <> r.id
        ORDER BY r.finished_at, s.agent_id LIMIT ${limit}`,
      decoder,
    );
    const found: UnsettledExecution[] = [];
    for (const schedule of schedules) {
      const run = schedule.lastRunId ? await database.get(sql`SELECT ${runsTable.select()} FROM agent_runs WHERE id = ${schedule.lastRunId}`, runDecoder) : undefined;
      if (run) found.push({ schedule, run });
    }
    return found;
  }

  /**
   * Assenta o fim da execucao `runId`: arma a nova tentativa (`retry`: o instante e o numero dela) ou, com `null`, so a
   * marca como vista. Uma vez so por execucao, e so se ela ainda e a ultima da tarefa e nao ha nova tentativa pendente:
   * o horario marcado ou o "Executar agora" que tomaram o lugar dela, e uma edicao que a descartou, vencem. Devolve se
   * assentou.
   */
  async settle(agentId: string, runId: string, retry: { at: Date; attempt: number } | null): Promise<boolean> {
    const { database, now } = this.context;
    return database.transaction(async (tx) => {
      const settled = await tx.execute(
        sql`UPDATE agent_schedules SET retry_at = ${retry?.at ?? null}, attempt = ${retry?.attempt ?? 0},
            meta = ${jsonMerge(sql.raw("meta"), { settledRunId: runId })}, updated_at = ${now()}
          WHERE agent_id = ${agentId} AND last_run_id = ${runId} AND retry_at IS NULL
            AND coalesce(json_extract(meta, '$.settledRunId'), '') <> ${runId}
          RETURNING agent_id`,
      );
      return settled.rows.length > 0;
    });
  }

  private enqueue(
    tx: Tx,
    schedule: AgentSchedule,
    entry: { trigger: ExecutionTrigger; scheduledFor: Date | null; attempt: number },
    _now: Date,
    options: { payload?: Record<string, unknown>; maxAttempts?: number; meta?: Record<string, unknown> },
  ): Promise<EnqueuedRun> {
    return enqueueInTransaction(tx, this.context, {
      userId: schedule.userId,
      agentId: schedule.agentId,
      kind: SCHEDULED_RUN_KIND,
      projectId: schedule.projectId ?? undefined,
      // O que a tela da execucao le (`AgentRunDto.meta`): a que tarefa agendada ela pertence e qual tentativa e.
      meta: { ...options.meta, scheduledTaskId: schedule.agentId, attempt: entry.attempt },
      payload: {
        ...options.payload,
        trigger: entry.trigger,
        scheduledFor: entry.scheduledFor?.toISOString() ?? null,
        attempt: entry.attempt,
      },
      maxAttempts: options.maxAttempts,
    });
  }

  private async insert(tx: Tx, input: NewSchedule): Promise<AgentSchedule> {
    const { now, newId } = this.context;
    if ((input.agentId === undefined) === (input.agent === undefined)) {
      throw new Error("A schedule needs exactly one of agentId or agent");
    }
    const at = now();
    let agentId = input.agentId;
    if (agentId === undefined && input.agent) {
      agentId = newId();
      await tx.execute(
        agentsTable.insert({ id: agentId, userId: input.userId, name: input.agent.name, config: input.agent.config ?? {}, createdAt: at, updatedAt: at }),
      );
    } else {
      const owned = await tx.get(sql`SELECT 1 AS owned FROM agents WHERE id = ${agentId ?? ""} AND user_id = ${input.userId}`);
      if (!owned) throw new Error(`Agent ${agentId} not found`);
    }
    await tx.execute(
      schedulesTable.insert({
        agentId,
        userId: input.userId,
        projectId: input.projectId ?? null,
        schedule: input.schedule,
        nextRunAt: input.nextRunAt ?? null,
        enabled: input.enabled ?? true,
        meta: input.meta ?? {},
        createdAt: at,
        updatedAt: at,
      }),
    );
    // A tarefa agendada e a rotina: uma thread com o id do agente, onde cada disparo entra como uma execucao.
    const agent = await tx.get(sql`SELECT name FROM agents WHERE id = ${agentId ?? ""}`, rowDecoder({ name: agentsTable.columns.name }));
    await tx.execute(
      sql`INSERT OR IGNORE INTO agent_threads (id, user_id, kind, title, project_id, situation, routine_agent_id, created_at, updated_at)
        VALUES (${agentId ?? ""}, ${input.userId}, 'routine', ${agent?.name ?? null}, ${input.projectId ?? null}, 'routines', ${agentId ?? ""}, ${at}, ${at})`,
    );
    return this.require(tx, agentId ?? "");
  }

  private async statesIn(tx: Tx, userId: string, agentId: string): Promise<ScheduledState[]> {
    const schedule = await tx.get(sql`SELECT ${projection} FROM agent_schedules WHERE agent_id = ${agentId} AND user_id = ${userId}`, decoder);
    const agent = schedule ? await tx.get(sql`SELECT ${agentsTable.select()} FROM agents WHERE id = ${agentId}`, agentDecoder) : undefined;
    if (!schedule || !agent) return [];
    const open = (await openExecutionIn(tx, agentId)) ?? null;
    const last = schedule.lastRunId
      ? ((await tx.get(sql`SELECT ${runsTable.select()} FROM agent_runs WHERE id = ${schedule.lastRunId}`, runDecoder)) ?? null)
      : null;
    return [{ agent, schedule, open, last, finished: isScheduleFinished(schedule, open, last) }];
  }

  private async require(tx: Tx, agentId: string): Promise<AgentSchedule> {
    const schedule = await tx.get(sql`SELECT ${projection} FROM agent_schedules WHERE agent_id = ${agentId}`, decoder);
    if (!schedule) throw new Error(`Schedule ${agentId} vanished`);
    return schedule;
  }
}
