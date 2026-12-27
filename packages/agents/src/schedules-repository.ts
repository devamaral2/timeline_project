import { agentOrigin, type ScheduleOrigin } from "./origin";
import { c, jsonMerge, rowDecoder, sql, type SqlExecutor, type SqlFragment, type Tx } from "@repo/sqlite";
import { deleteAgentIn } from "./agents-repository";
import { type EnqueuedRun, enqueueInTransaction, refuseInTransaction } from "./enqueue";
import { FREE_LIMIT_CODE, freeLimitMessage } from "./free-usage";
import { freeRefusalIn, type UsageReservation } from "./usage-repository";
import { RunCancelledError } from "./errors";
import { assertFence } from "./events-repository";
import type { Agent, AgentRun, AgentSchedule, JobFence } from "./records";
import { FINISHED, hasOpenExecution, isScheduleFinished, openExecutionIn, promoteFinishedOnceIn, SCHEDULED_RUN_KIND, THREAD_PROMOTED } from "./schedule-state";
import type { StoreContext } from "./store-context";
import { agentsTable, runsTable, schedulesTable } from "./tables";

const runDecoder = rowDecoder(runsTable.columns);
const agentDecoder = rowDecoder(agentsTable.columns);

const projection = schedulesTable.select();
const decoder = rowDecoder(schedulesTable.columns);

export { isScheduleFinished, SCHEDULED_RUN_KIND };

/** Uma execucao encerrada com falha que o agendamento ainda nao viu (ver `SchedulesRepository.unsettled`). */
export interface UnsettledExecution {
  schedule: AgentSchedule;
  run: AgentRun;
}

export type ExecutionTrigger = "schedule" | "retry" | "manual";

/**
 * Quem pede uma criacao ou uma edicao. `agent` (chave de acesso, token de execucao, a ferramenta do chat) deixa a tarefa
 * esperando a ativacao da pessoa: `enabled = 0`, sem proximo instante nem nova tentativa (ADR 0081). Quem chama o tira da
 * credencial do pedido, nunca de um argumento do cliente ou do modelo.
 */
export type ScheduleAuthor = "person" | "agent";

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
  /** A classe da instrucao (ADR 0082). Ausente, `person`. */
  origin?: ScheduleOrigin;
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
  /**
   * Quem paga a execucao de cada pessoa (spec #436). Decidido antes da transacao; o registro de uso, e no gratis a vaga,
   * nasce junto com a execucao. Sem vaga, a execucao nasce ja falhada, com o motivo e sem nova tentativa, e o proximo
   * horario segue.
   */
  usageFor?: (userId: string) => Promise<UsageReservation>;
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
  /** O registro de uso do "Executar agora" (spec #436); no gratis sem vaga, `FreeLimitReachedError` e nada e criado. */
  usage?: UsageReservation;
}

/** O que `createLimited` acrescenta ao `NewSchedule`: o teto, a origem que a torna idempotente e a posse do turno. */
export interface NewLimitedSchedule extends Omit<NewSchedule, "enabled"> {
  author: ScheduleAuthor;
  /** A classe de quem pede (ADR 0082): a da execucao do agente, ou `person`. A de um agente nunca fica `person`. */
  origin: ScheduleOrigin;
  /** Quantas tarefas agendadas ativas a pessoa pode ter; a da pessoa que passaria disso e recusada (`limit`). */
  maxActive: number;
  /** Quantas podem esperar a ativacao; a do agente que passaria disso e recusada (`pending_limit`). */
  maxPending: number;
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
  | { outcome: "limit" }
  | { outcome: "pending_limit" };

/** `no_next_run`: o agendamento nao tem mais vez nenhuma, e a tarefa segue esperando. */
export type ActivateScheduleResult = "activated" | "already_active" | "not_found" | "limit" | "no_next_run";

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

/**
 * A classe da tarefa depois de uma edicao (ADR 0082). A pessoa so a devolve a `person` escrevendo a instrucao (sem instrucao,
 * o nome); mexer no horario ou no projeto a deixa como esta. A edicao de um agente nunca melhora a classe.
 */
function originAfterEdit(state: ScheduledState, edit: ScheduleEdit, options: { author: ScheduleAuthor; origin: ScheduleOrigin }): ScheduleOrigin {
  const stored = state.schedule.origin;
  if (options.author === "agent" || options.origin !== "person") return agentOrigin(stored, options.origin);
  const instruction = (state.agent.config as { instruction?: unknown } | null)?.instruction;
  const rewritten =
    typeof instruction === "string" && instruction.trim() !== ""
      ? edit.instruction !== undefined && edit.instruction !== instruction
      : (edit.instruction !== undefined && edit.instruction.trim() !== "") || (edit.name !== undefined && edit.name !== state.agent.name);
  return rewritten ? "person" : stored;
}

/** A tarefa agendada com o que o estado dela precisa: o agente, a execucao aberta e a ultima. */
export interface ScheduledState {
  agent: Agent;
  schedule: AgentSchedule;
  open: AgentRun | null;
  last: AgentRun | null;
  /** A de uma unica vez que ja rodou, terminou e nao tem mais nada a esperar: nao conta entre as ativas. */
  finished: boolean;
}

/** A situacao da thread de um agendamento: a de uma vez (`mode: "once"`) espera em Reservadas, a recorrente e Rotina. */
export function scheduleThreadSituation(schedule: unknown): "reserved" | "routines" {
  return (schedule as { mode?: unknown } | null)?.mode === "once" ? "reserved" : "routines";
}

async function activeCountIn(executor: SqlExecutor, userId: string, except?: string): Promise<number> {
  const row = await executor.get(
    sql`SELECT count(*) AS total FROM agent_schedules s
      WHERE s.user_id = ${userId} AND s.enabled = 1 AND s.agent_id <> ${except ?? ""} AND NOT ${FINISHED}`,
    rowDecoder({ total: c.integer }),
  );
  return row?.total ?? 0;
}

async function pendingCountIn(executor: SqlExecutor, userId: string): Promise<number> {
  const row = await executor.get(
    sql`SELECT count(*) AS total FROM agent_schedules WHERE user_id = ${userId} AND enabled = 0`,
    rowDecoder({ total: c.integer }),
  );
  return row?.total ?? 0;
}

/**
 * O agente da pessoa que respondia na execucao que cria a tarefa (a decisao do Roteador no log dela). Fica na tarefa porque a
 * execucao some com a conversa apagada, e a tarefa continua: e por ele que a agendada sabe o que a pessoa desligou (ADR 0096).
 */
async function answeringAgentIn(executor: SqlExecutor, runId: unknown): Promise<string | undefined> {
  if (typeof runId !== "string") return undefined;
  const row = await executor.get(
    sql`SELECT json_extract(payload, '$.agent.id') AS "agentId" FROM agent_run_events
      WHERE run_id = ${runId} AND type = 'routing.decision' AND json_extract(payload, '$.destination') IS NOT NULL ORDER BY seq LIMIT 1`,
    rowDecoder({ agentId: c.text.nullable() }),
  );
  return row?.agentId ?? undefined;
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
   * pedidos ao mesmo tempo nao passam do teto. A de `author: "agent"` nasce esperando a ativacao (sem proximo instante),
   * nao conta nas ativas e tem o teto proprio `maxPending`; as duas cadeias de criacao (API e chat do worker) acabam aqui.
   * A mesma `createdFrom` devolve a que ja criou (`existing`), tambem com o teto cheio. Com `guard`, quem cria e um turno: sem a posse do job, `LeaseLostError`; com o cancelamento pedido,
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
      const pending = input.author === "agent";
      if (pending) {
        if ((await pendingCountIn(tx, input.userId)) >= input.maxPending) return { outcome: "pending_limit" };
      } else if ((await activeCountIn(tx, input.userId)) >= input.maxActive) return { outcome: "limit" };
      const creator = pending ? await answeringAgentIn(tx, input.meta?.createdByRunId) : undefined;
      const meta = {
        ...input.meta,
        ...(creator === undefined ? {} : { createdByAgentId: creator }),
        ...(input.createdFrom === undefined ? {} : { createdFrom: input.createdFrom }),
      };
      const waiting = pending ? { enabled: false, nextRunAt: null } : { enabled: true };
      const origin = pending ? agentOrigin(input.origin) : input.origin;
      return { outcome: "created", schedule: await this.insert(tx, { ...input, ...waiting, meta, origin }) };
    });
  }

  /**
   * A ativacao pela pessoa de uma que espera: confere o teto de ativas e grava o proximo instante, que `nextRun` calcula
   * do agendamento gravado, na mesma transacao. A que ja esta ativa fica como esta.
   */
  async activate(
    agentId: string,
    userId: string,
    options: { maxActive: number; nextRun: (schedule: unknown) => Date | null },
  ): Promise<ActivateScheduleResult> {
    const { database, now } = this.context;
    return database.transaction(async (tx) => {
      const [state] = await this.statesIn(tx, userId, agentId);
      if (!state) return "not_found";
      if (state.schedule.enabled) return "already_active";
      if ((await activeCountIn(tx, userId)) >= options.maxActive) return "limit";
      const nextRunAt = options.nextRun(state.schedule.schedule);
      if (!nextRunAt) return "no_next_run";
      await tx.execute(
        sql`UPDATE agent_schedules SET enabled = 1, next_run_at = ${nextRunAt}, retry_at = NULL, attempt = 0, updated_at = ${now()}
          WHERE agent_id = ${agentId}`,
      );
      return "activated";
    });
  }

  /** As tarefas agendadas que uma execucao criou (`meta.createdByRunId`), na ordem em que nasceram, como estao agora. */
  async createdByRun(userId: string, runId: string): Promise<{ agentId: string; name: string; enabled: boolean }[]> {
    const rows = await this.context.database.all(
      sql`SELECT s.agent_id AS "agentId", a.name AS "name", s.enabled AS "enabled"
        FROM agent_schedules s JOIN agents a ON a.id = s.agent_id
        WHERE s.user_id = ${userId} AND json_extract(s.meta, '$.createdByRunId') = ${runId}
        ORDER BY s.created_at, s.agent_id`,
      rowDecoder({ agentId: c.text, name: c.text, enabled: c.boolean }),
    );
    return rows;
  }

  /** Quantas tarefas agendadas a pessoa tem ativas (as de uma vez que acabaram e as que esperam a ativacao nao contam). */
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
   * que tinha acabado volta a esperar, e entao precisa de vaga entre as `maxActive`. A edicao de um agente numa que ainda
   * vale (ou que o agendamento novo faria valer) a devolve a espera da ativacao; a da pessoa nao ativa a que espera.
   */
  async edit(
    agentId: string,
    userId: string,
    edit: ScheduleEdit,
    options: { maxActive: number; author: ScheduleAuthor; origin: ScheduleOrigin },
  ): Promise<EditScheduleResult> {
    const { database, now } = this.context;
    return database.transaction(async (tx) => {
      const [state] = await this.statesIn(tx, userId, agentId);
      if (!state) return "not_found";
      const pauses = options.author === "agent" && (!state.finished || edit.reschedule !== undefined);
      // Depois desta edicao ela fica ativa? So a ativa ganha proximo instante e ocupa vaga.
      const active = state.schedule.enabled && !pauses;
      // A de uma vez que acabou, ou a que so roda por um "Executar agora" alem do teto, ocuparia uma vaga com o horario novo.
      const needsSlot = active && (state.finished || state.open?.meta.overLimit === true);
      if (edit.reschedule && needsSlot && (await activeCountIn(tx, userId, agentId)) >= options.maxActive) return "limit";
      const at = now();
      if (edit.name !== undefined || edit.instruction !== undefined) {
        const config = { ...((state.agent.config as Record<string, unknown> | null) ?? {}) };
        if (edit.instruction !== undefined) config.instruction = edit.instruction;
        await tx.execute(
          sql`UPDATE agents SET name = ${edit.name ?? state.agent.name}, config = ${sql.json(config)}, updated_at = ${at} WHERE id = ${agentId}`,
        );
      }
      const assignments = [sql`updated_at = ${at}`, sql`origin = ${originAfterEdit(state, edit, options)}`];
      if (edit.projectId !== undefined) assignments.push(sql`project_id = ${edit.projectId}`);
      if (edit.reschedule) assignments.push(sql`schedule = ${sql.json(edit.reschedule.schedule)}`);
      if (pauses) assignments.push(sql`enabled = 0`);
      if (edit.reschedule || pauses) {
        assignments.push(
          sql`next_run_at = ${active ? (edit.reschedule?.nextRunAt ?? null) : null}`,
          sql`retry_at = NULL`,
          sql`attempt = 0`,
        );
        // O agendamento novo vale de novo: quando acabar, a thread volta a ser promovida uma vez (`promoteFinishedOnceIn`).
        const meta = { ...(edit.reschedule ? { [THREAD_PROMOTED]: false } : {}), ...(state.open ? { noRetryRunId: state.open.id } : {}) };
        assignments.push(sql`meta = ${jsonMerge(sql.raw("meta"), meta)}`);
      }
      await tx.execute(sql`UPDATE agent_schedules SET ${sql.join(assignments)} WHERE agent_id = ${agentId}`);
      // Um agendamento novo ressitua a thread pelo modo dele (a de uma vez espera em Reservadas, a recorrente e Rotina), tambem a de
      // uma vez que ja tinha acabado e voltou a esperar.
      if (edit.reschedule) {
        await tx.execute(
          sql`UPDATE agent_threads SET situation = ${scheduleThreadSituation(edit.reschedule.schedule)}, updated_at = ${at}
            WHERE routine_agent_id = ${agentId} AND user_id = ${userId}`,
        );
      }
      // A rotina espelha o nome e o projeto da tarefa (a thread de mesmo id).
      if (edit.name !== undefined) await tx.execute(sql`UPDATE agent_threads SET title = ${edit.name}, updated_at = ${at} WHERE id = ${agentId} AND user_id = ${userId}`);
      if (typeof edit.projectId === "string") {
        await tx.execute(sql`UPDATE agent_threads SET project_id = ${edit.projectId}, updated_at = ${at} WHERE id = ${agentId} AND user_id = ${userId}`);
      }
      return "updated";
    });
  }

  /**
   * Cancela a tarefa agendada (ADR 0045, "Cancelar rotina"): cancela a execucao aberta e apaga o agente (o agendamento vai
   * por cascata, entao ela deixa de disparar e libera a vaga das ativas). A thread e as execucoes ficam, sem o agente, e a
   * thread vai para Finalizadas, se o agendamento ainda valia (a de uma vez que ja acabou era thread comum: a decisao da pessoa
   * sobre ela fica). A execucao que um worker ainda roda para quando ele ve o cancelamento. `false`: nao existe, ou e de outro.
   */
  async remove(agentId: string, userId: string): Promise<boolean> {
    const { database, now } = this.context;
    return database.transaction(async (tx) => {
      const [state] = await this.statesIn(tx, userId, agentId);
      if (!state) return false;
      const at = now();
      if (!state.finished) {
        await tx.execute(
          sql`UPDATE agent_threads SET situation = 'finished', updated_at = ${at} WHERE routine_agent_id = ${agentId} AND user_id = ${userId}`,
        );
      }
      return deleteAgentIn(tx, this.context, agentId, userId, at, { runs: "keep" });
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
    const limit = options.limit ?? 10;
    // A decisao le o `app.db` e o catalogo, entao sai antes da transacao; a vaga e contada dentro dela.
    const usages = new Map<string, UsageReservation>();
    if (options.usageFor) {
      for (const { userId } of await this.due(database, options.now ?? clock(), limit)) {
        if (!usages.has(userId)) usages.set(userId, await options.usageFor(userId));
      }
    }
    return database.transaction(async (tx) => {
      const now = options.now ?? clock();
      const claimed: ClaimedExecution[] = [];
      for (const schedule of await this.due(tx, now, limit)) {
        const usage = usages.get(schedule.userId);
        // Venceu entre a decisao e a transacao: a proxima varredura a pega.
        if (options.usageFor && !usage) continue;
        const scheduledDue = schedule.nextRunAt !== null && schedule.nextRunAt <= now;
        const trigger = scheduledDue ? "schedule" : "retry";
        const instant = (scheduledDue ? schedule.nextRunAt : schedule.retryAt) as Date;
        const attempt = scheduledDue ? 1 : Math.max(schedule.attempt, 1);
        const enqueued = await this.dispatch(tx, schedule, { trigger, scheduledFor: instant, attempt }, now, { ...options, usage });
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

  /** As tarefas vencidas, ligadas e sem execucao aberta, da mais atrasada para a menos. */
  private due(executor: SqlExecutor, now: Date, limit: number): Promise<AgentSchedule[]> {
    return executor.all(
      sql`SELECT ${schedulesTable.select("s")} FROM agent_schedules s
        WHERE s.enabled = 1
          AND ((s.next_run_at IS NOT NULL AND s.next_run_at <= ${now}) OR (s.retry_at IS NOT NULL AND s.retry_at <= ${now}))
          AND NOT ${hasOpenExecution}
        ORDER BY min(coalesce(s.next_run_at, s.retry_at), coalesce(s.retry_at, s.next_run_at)), s.agent_id
        LIMIT ${limit}`,
      decoder,
    );
  }

  /**
   * A execucao do horario marcado (ou da nova tentativa). Sem vaga gratis ela nao e recusada, o que desfaria o claim das
   * outras tarefas e deixaria esta vencida para sempre: nasce falhada, com o motivo, e o varredor nao tenta de novo.
   */
  private async dispatch(
    tx: Tx,
    schedule: AgentSchedule,
    entry: { trigger: ExecutionTrigger; scheduledFor: Date | null; attempt: number },
    now: Date,
    options: { payload?: Record<string, unknown>; maxAttempts?: number; usage?: UsageReservation },
  ): Promise<EnqueuedRun> {
    const refusal = options.usage ? await freeRefusalIn(tx, schedule.userId, options.usage) : undefined;
    // A que dispara sozinha e do sistema: recusa-la aqui desfaria o claim das outras tarefas.
    if (!refusal) return this.enqueue(tx, schedule, entry, now, { ...options, systemOwned: true });
    const enqueued = await this.enqueue(tx, schedule, entry, now, { payload: options.payload, maxAttempts: options.maxAttempts, meta: { noRetry: true }, systemOwned: true });
    return refuseInTransaction(tx, enqueued, `${FREE_LIMIT_CODE}: ${freeLimitMessage(refusal.limit)}`, now);
  }

  /**
   * "Executar agora": cria a execucao sem tocar no proximo horario. Com uma aberta, devolve `open` e nada e criado. Toma
   * o lugar da nova tentativa pendente. Na que espera a ativacao, roda uma vez, sem a ativar e sem nova tentativa.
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
      let meta: Record<string, unknown> | undefined = schedule.enabled ? undefined : { noRetry: true };
      if (schedule.enabled && options.maxActive !== undefined) {
        const [state] = await this.statesIn(tx, userId, agentId);
        if (state?.finished && (await activeCountIn(tx, userId)) >= options.maxActive) meta = { noRetry: true, overLimit: true };
      }
      // A instrucao vai no pedido: um agente que editar a tarefa depois do clique nao troca o que esta execucao vai rodar.
      const agent = await tx.get(
        sql`SELECT ${agentsTable.select()} FROM agents WHERE id = ${agentId} AND user_id = ${userId}`,
        rowDecoder({ config: agentsTable.columns.config }),
      );
      const instruction = (agent?.config as { instruction?: unknown } | null)?.instruction;
      const payload = { ...options.payload, ...(typeof instruction === "string" && instruction.trim() !== "" ? { instruction } : {}) };
      const enqueued = await this.enqueue(tx, schedule, { trigger: "manual", scheduledFor: null, attempt: 1 }, now, { ...options, meta, payload });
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
      const at = now();
      const settled = await tx.execute(
        sql`UPDATE agent_schedules SET retry_at = ${retry?.at ?? null}, attempt = ${retry?.attempt ?? 0},
            meta = ${jsonMerge(sql.raw("meta"), { settledRunId: runId })}, updated_at = ${at}
          WHERE agent_id = ${agentId} AND last_run_id = ${runId} AND retry_at IS NULL
            AND coalesce(json_extract(meta, '$.settledRunId'), '') <> ${runId}
          RETURNING agent_id`,
      );
      // A de uma vez que falhou sem nova tentativa acabou agora: a thread dela vira comum.
      if (settled.rows.length > 0) await promoteFinishedOnceIn(tx, agentId, at);
      return settled.rows.length > 0;
    });
  }

  private enqueue(
    tx: Tx,
    schedule: AgentSchedule,
    entry: { trigger: ExecutionTrigger; scheduledFor: Date | null; attempt: number },
    _now: Date,
    options: { payload?: Record<string, unknown>; maxAttempts?: number; meta?: Record<string, unknown>; usage?: UsageReservation; systemOwned?: boolean },
  ): Promise<EnqueuedRun> {
    return enqueueInTransaction(tx, this.context, {
      ...(options.usage ? { usage: options.usage } : {}),
      systemOwned: options.systemOwned,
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
      // A instrucao escrita depois de ler algo de fora faz a execucao nascer `tool` (ADR 0082).
      origin: schedule.origin === "tool" ? "tool" : undefined,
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
        origin: input.origin ?? "person",
        createdAt: at,
        updatedAt: at,
      }),
    );
    // A tarefa agendada e a rotina: uma thread com o id do agente, onde cada disparo entra como uma execucao. A recorrente nasce em
    // Rotinas; a de uma vez, em Reservadas, ate disparar e acabar (ADR 0045).
    const agent = await tx.get(sql`SELECT name FROM agents WHERE id = ${agentId ?? ""}`, rowDecoder({ name: agentsTable.columns.name }));
    await tx.execute(
      sql`INSERT OR IGNORE INTO agent_threads (id, user_id, kind, title, project_id, situation, routine_agent_id, created_at, updated_at)
        VALUES (${agentId ?? ""}, ${input.userId}, 'routine', ${agent?.name ?? null}, ${input.projectId ?? null}, ${scheduleThreadSituation(input.schedule)}, ${agentId ?? ""}, ${at}, ${at})`,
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
