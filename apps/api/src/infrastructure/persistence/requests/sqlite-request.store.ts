import type { TokenUsage } from "../../../api-core/agent/gateways/structured-completion.gateway";
import { createHash } from "node:crypto";
import type {
  AgentRequestKind,
  AgentTraceDto,
  AgentTraceEntryDto,
  ModelSelection,
  RequestErrorCode,
  RequestQueryResult,
  RequestRoute,
  RequestScreenContext,
} from "@repo/contracts";
import { stepLabel } from "../../../api-core/requests/request-config";
import { finalizeConcurrencyKey, REQUEST_JOBS, type RequestAgent } from "../../../api-core/requests/request-steps";
import type {
  DispatchRecord,
  EntitySummary,
  PriorTurn,
  FailedStep,
  LinkRecord,
  NewEntity,
  NewRequest,
  NewStep,
  RequestEntityRecord,
  RequestOutcome,
  RequestRecord,
  RequestStore,
  RequestTarget,
  RequestTurn,
  StepInput,
  StepRecord,
  StepThought,
  TurnRef,
} from "../../../api-core/requests/request-store";
import { chatTitleOf, type EntryKind, type EntryRole, type ProjectRef, type Situation } from "../../../domain";
import { enqueueJobInTransaction } from "../../jobs/job-context";
import { taskArtifactRelation, taskEntries, tasks, taskTaskRelation, type TaskEntryRow } from "../database/tables";
import { c, type Db, jsonMerge, NOW, rowDecoder, sql, type SqlExecutor, type Tx } from "@repo/sqlite";
import { agentStatusesBefore, isChatKind, CHAT_REOPENABLE_AGENT_STATUSES, FINAL_AGENT_STATUSES, isFinalAgentStatus, OPEN_AGENT_STATUSES, REVIEW_SITUATION_ON_CLOSE, startStatusOf } from "../../../domain/agent-status";
import type { AgentTaskStatus } from "../../../domain/sets";
import { sqlList } from "../database/schema/sets";
import { IN_PROGRESS, onCloseSituation, OPEN_REQUEST, STOPPED_STATUS, STOPPED_STATUS_OF_STEP, before } from "./agent-status-sql";
import { insertAgentTask, newOrderedId } from "./request-rows";

type Row = Record<string, unknown>;

/** Quem executa SQL: a transacao do escritor em lote, uma transacao propria ou o banco solto. */
type Executor = Pick<SqlExecutor, "execute">;

type EntryRow = TaskEntryRow;

/** O pedido com o projeto e a sessao: as chaves sao os apelidos de `REQUEST_SELECT`. */
const requestRow = rowDecoder({
  id: tasks.columns.id,
  userId: tasks.columns.userId,
  kind: tasks.columns.kind,
  status: tasks.columns.status,
  situation: tasks.columns.situation,
  name: tasks.columns.name,
  data: tasks.columns.data,
  createdAt: tasks.columns.createdAt,
  updatedAt: tasks.columns.updatedAt,
  finishedAt: tasks.columns.finishedAt,
  sessionId: c.text.nullable(),
  projectId: c.text,
  projectName: c.text,
  projectPersonal: c.boolean,
});
type RequestRow = ReturnType<typeof requestRow.decode>;
type StepRow = ReturnType<typeof stepRow.decode>;

const stepRow = rowDecoder({
  id: tasks.columns.id,
  status: tasks.columns.status,
  name: tasks.columns.name,
  data: tasks.columns.data,
  startedAt: tasks.columns.startedAt,
  finishedAt: tasks.columns.finishedAt,
});

/** Uma entidade tocada, vinda das duas consultas de `entities` (a tarefa e o artefato tem as mesmas colunas). */
const touchedRow = rowDecoder({
  sourceId: c.text,
  step: c.boolean,
  kind: c.oneOf(["task", "artifact"] as const),
  id: c.text,
  relation: c.text,
  name: c.text,
  taskKind: c.text.nullable(),
  startedAt: c.timestamp.nullable(),
  estimatedFinishAt: c.timestamp.nullable(),
  series: c.boolean,
  artifactType: c.text.nullable(),
  preview: c.text.nullable(),
});

const finalizedRow = rowDecoder({
  data: c.json<{ entity: { kind: string; id: string }; links?: LinkRecord[] }>(),
});

/** Um turno da conversa, lido das entradas: `closed` quando ele ja tem a entrada de fim (`result` com `type: "turn"`). */
const turnMarkRow = rowDecoder({ id: c.text, closed: c.boolean, route: c.text.nullable(), job: c.text.nullable() });
const closedRow = rowDecoder({ id: c.text, data: tasks.columns.data, status: tasks.columns.status });
const kindRow = rowDecoder({ kind: tasks.columns.kind, userId: tasks.columns.userId, status: tasks.columns.status });
const acceptedRow = rowDecoder({ response: c.json<{ requestId?: unknown }>().nullable() });
const ownerRow = rowDecoder({ userId: tasks.columns.userId });
const idRow = rowDecoder({ id: c.text });
const situationRow = rowDecoder({ situation: tasks.columns.situation });
const nameRow = rowDecoder({ name: tasks.columns.name });
const contentRow = rowDecoder({ content: taskEntries.columns.content });

/** A chave de idempotencia do reenvio da mesma mensagem (`idempotency_keys.scope`). */
export const REQUEST_IDEMPOTENCY_SCOPE = "request";

const TITLE_CHARS = 80;
const TEXT_PREVIEW_CHARS = 200;

const ACTION = { create: "criou", update: "atualizou", delete: "apagou" } as const;
const TASK_RELATION = { create: "generates", update: "updates", delete: "deletes" } as const;
const ARTIFACT_RELATION = { create: "creates", update: "updates", delete: "deletes" } as const;
const OPERATION: Record<string, RequestEntityRecord["operation"]> = {
  generates: "create", creates: "create", updates: "update", deletes: "delete",
};

/** O nome do pedido: o inicio do que o usuario pediu, numa linha. E o que a agenda e a lista de tarefas mostram. */
export function requestTitleOf(text: string): string {
  const line = text.trim().replace(/\s+/g, " ");
  return line.length <= TITLE_CHARS ? line : `${line.slice(0, TITLE_CHARS - 1)}…`;
}

/**
 * O nome provisorio da conversa (tarefa `chat`): o titulo por codigo da primeira mensagem (`chatTitleOf`) e, se a
 * mensagem era so saudacao ou comando e nao sobrou nada, o comeco dela como nos outros pedidos.
 */
export function chatRequestTitleOf(text: string): string {
  return chatTitleOf(text) || requestTitleOf(text);
}

const iso = (value: Date | null): string | undefined => value?.toISOString();

/**
 * O pedido e os passos como tarefas de agente (ADR 0013). O que se acrescenta a eles sao entradas, o que um
 * passo tocou sao relacoes partindo dele, e os jobs entram sempre na mesma transacao que o estado.
 */
export class SqliteRequestStore implements RequestStore {
  constructor(private readonly database: Db) {}

  /** A transacao do escritor em lote, ou uma nova. */
  private inTransaction<T>(tx: unknown | undefined, run: (tx: Tx) => Promise<T>): Promise<T> {
    if (tx) return run(tx as Tx);
    return this.database.transaction((own) => run(own));
  }

  async start(input: NewRequest): Promise<{ requestId: string; turnId?: string; created: boolean }> {
    return this.inTransaction(undefined, async (tx) => {
      const chat = isChatKind(input.kind);
      // Uma conversa do usuario continua com a mensagem nova, desde que seja da mesma rota: a rota (assistente da agenda,
      // Hermes ou modelo) e fixada pelo primeiro turno. Qualquer outra `sessionId` (um pedido antigo, so de leitura, ou
      // uma conversa de outra rota) abre uma conversa nova, que herda o projeto dela.
      const continued = chat && input.sessionId
        ? await tx.get(sql`
          SELECT id FROM tasks
          WHERE id = ${input.sessionId} AND user_id = ${input.userId} AND kind = 'chat' AND deleted_at IS NULL
            AND COALESCE(data->>'mode', 'steps') = ${input.route}`, idRow)
        : undefined;
      const requestId = continued?.id ?? newOrderedId();
      // A protecao contra reenviar a mesma mensagem nao pode depender de um job, que e apagado: mora aqui.
      if (input.clientMessageId) {
        const hash = createHash("sha256").update(`${input.route}\n${input.text}`).digest("hex");
        const claimed = await tx.execute(sql`
          INSERT INTO idempotency_keys (user_id, scope, key, request_hash, response)
          VALUES (${input.userId}, ${REQUEST_IDEMPOTENCY_SCOPE}, ${input.clientMessageId}, ${hash}, ${sql.json({ requestId })})
          ON CONFLICT DO NOTHING
          RETURNING key`);
        if (claimed.rows.length === 0) {
          const existing = await tx.get(sql`
            SELECT response FROM idempotency_keys
            WHERE user_id = ${input.userId} AND scope = ${REQUEST_IDEMPOTENCY_SCOPE} AND key = ${input.clientMessageId}`, acceptedRow);
          const accepted = existing?.response?.requestId;
          if (typeof accepted !== "string") throw new Error("Idempotency key without an accepted request");
          return { requestId: accepted, ...(chat ? { turnId: input.clientMessageId } : {}), created: false };
        }
      }

      if (!chat) {
        await insertAgentTask(tx, {
          id: requestId,
          userId: input.userId,
          kind: "request",
          // O pedido que passa pelo agente de roteamento (e a edicao por alvo) nasce `preparing`: ainda nao tem destino.
          status: startStatusOf(input.route),
          name: requestTitleOf(input.text),
          data: {
            route: input.route,
            ...(input.context ? { context: input.context } : {}),
            ...(input.target ? { target: input.target } : {}),
            ...(input.forceFallback ? { forceFallback: true } : {}),
            ...(input.model ? { model: input.model } : {}),
            ...(input.clientMessageId ? { clientMessageId: input.clientMessageId } : {}),
          },
          project: {
            ...(input.projectId ? { projectId: input.projectId } : {}),
            ...(input.sessionId ? { sessionId: input.sessionId } : {}),
            // So a tarefa tem projeto: o alvo que e artefato nao decide nada.
            ...(input.target?.entityType === "task" ? { targetTaskId: input.target.entityId } : {}),
          },
        });
        await this.append(tx, requestId, { kind: "message", role: "user", content: input.text });
        if (input.sessionId) {
          await tx.execute(taskTaskRelation.insert({ fromTaskId: input.sessionId, toTaskId: requestId, relation: "follow_up" }));
        }
        await enqueueJobInTransaction(tx, {
          kind: input.job, userId: input.userId, actorId: input.userId, taskId: requestId,
          payload: { requestId }, dedupeKey: requestId,
        });
        return { requestId, created: true };
      }

      // A conversa: a primeira mensagem a cria, as seguintes acrescentam um turno. O turno e a mensagem dele; a rota, o
      // job que o comeca, a tela e o `fallback:` ficam na entrada, porque cada turno tem os seus. O modelo e da conversa
      // inteira: o do primeiro turno vale.
      const turnId = input.clientMessageId ?? newOrderedId();
      if (!continued) {
        await insertAgentTask(tx, {
          id: requestId,
          userId: input.userId,
          kind: "chat",
          status: startStatusOf(input.route),
          name: chatRequestTitleOf(input.text),
          // `mode` e a rota da conversa, fixada aqui e nunca mais mudada (`route` anda com o turno: o despacho pode passar o
          // turno ao Hermes ou ao modelo sem a conversa deixar de ser a do assistente).
          data: { mode: input.route, route: input.route, ...(input.model ? { model: input.model } : {}) },
          project: {
            ...(input.projectId ? { projectId: input.projectId } : {}),
            ...(input.sessionId ? { sessionId: input.sessionId } : {}),
          },
        });
      }
      await this.append(tx, requestId, {
        kind: "message", role: "user", content: input.text,
        data: {
          route: input.route, job: input.job,
          ...(input.context ? { context: input.context } : {}),
          ...(input.forceFallback ? { forceFallback: true } : {}),
        },
      }, turnId);
      if (continued) await this.startNextTurnIn(tx, requestId);
      else await this.enqueueTurn(tx, requestId, input.userId, turnId, input.job, turnId);
      return { requestId, turnId, created: true };
    });
  }

  /**
   * O job que comeca um turno. Numa conversa cada turno tem o seu (`dedupeKey` e o turno) e todos levam o id da conversa
   * como `concurrency_key`: dois jobs de turno da mesma conversa nunca rodam juntos, e conversas diferentes sim.
   */
  private async enqueueTurn(tx: Tx, requestId: string, userId: string, turnId: string, kind: string, dedupeKey: string): Promise<void> {
    await enqueueJobInTransaction(tx, {
      kind, userId, actorId: userId, taskId: requestId,
      payload: { requestId, turnId }, dedupeKey, concurrencyKey: requestId,
    });
  }

  async startNextTurn(requestId: string): Promise<void> {
    await this.inTransaction(undefined, (tx) => this.startNextTurnIn(tx, requestId));
  }

  async setProject(requestId: string, userId: string, project: ProjectRef): Promise<boolean> {
    // O projeto tem de ser do mesmo usuario: o catalogo vem dele, e a gravacao confere de novo, no mesmo comando.
    const moved = await this.database.execute(sql`
      UPDATE tasks SET project_id = ${project.id}, revision = revision + 1, updated_at = ${NOW}
      WHERE id = ${requestId} AND user_id = ${userId} AND actor = 'agent' AND kind = 'chat' AND deleted_at IS NULL
        AND EXISTS (SELECT 1 FROM projects WHERE id = ${project.id} AND user_id = ${userId})
      RETURNING id`);
    return moved.rows.length > 0;
  }

  async setSkipReview(requestId: string, userId: string, skipReview: boolean): Promise<{ skipReview: boolean; situation?: Situation } | undefined> {
    // Uma gravacao so: a opcao e, ao desligar numa conversa que ja terminou, a situacao `to_review` (o check do banco so
    // deixa situacao em status final).
    const situation = skipReview
      ? sql`situation`
      : sql`CASE WHEN status IN (${sqlList(FINAL_AGENT_STATUSES)}) THEN ${REVIEW_SITUATION_ON_CLOSE} ELSE situation END`;
    const changed = await this.database.execute(sql`
      UPDATE tasks SET situation = ${situation}, revision = revision + 1, updated_at = ${NOW},
        data = ${jsonMerge(sql.raw("data"), { skipReview })}
      WHERE id = ${requestId} AND user_id = ${userId} AND actor = 'agent' AND kind = 'chat' AND deleted_at IS NULL
      RETURNING situation`, situationRow);
    const [row] = changed.rows;
    if (!row) return undefined;
    return { skipReview, ...(row.situation ? { situation: row.situation as Situation } : {}) };
  }

  /** Os turnos da conversa, do mais antigo para o mais novo: `closed` e se ja tem a entrada de fim. Vazio fora de uma conversa. */
  private async turnMarks(executor: Pick<SqlExecutor, "all">, requestId: string) {
    return executor.all(sql`
      SELECT m.data->>'turnId' AS id, m.data->>'route' AS route, m.data->>'job' AS job,
        EXISTS (
          SELECT 1 FROM task_entries r
          WHERE r.task_id = m.task_id AND r.kind = 'result' AND r.data->>'type' = 'turn' AND r.data->>'turnId' = m.data->>'turnId'
        ) AS closed
      FROM task_entries m
      WHERE m.task_id = ${requestId} AND m.kind = 'message' AND m.role = 'user' AND m.data->>'turnId' IS NOT NULL
      ORDER BY m.id`, turnMarkRow);
  }

  /** O turno em andamento: o mais antigo aberto ou, sem nenhum, o ultimo. Nada fora de uma conversa. */
  private async currentTurnId(executor: Pick<SqlExecutor, "all">, requestId: string): Promise<string | undefined> {
    const marks = await this.turnMarks(executor, requestId);
    return (marks.find((mark) => !mark.closed) ?? marks.at(-1))?.id;
  }

  /**
   * A conversa parada com um turno esperando: volta a andar com o status inicial da rota do turno (sem situacao nem fim),
   * limpa o que o turno anterior deixou na tarefa e enfileira o job do turno. Nada acontece com a conversa que
   * tem um turno em andamento, ou nenhum esperando.
   */
  private async startNextTurnIn(tx: Tx, requestId: string): Promise<void> {
    const task = await tx.get(sql`
      SELECT kind, user_id AS "userId", status FROM tasks WHERE id = ${requestId} AND actor = 'agent' AND kind = 'chat'`, kindRow);
    if (!task || !isFinalAgentStatus(task.status)) return;
    const next = (await this.turnMarks(tx, requestId)).find((mark) => !mark.closed);
    if (!next?.job) return;
    const route = (next.route ?? "steps") as RequestRoute;
    const reopened = await tx.execute(sql`
      UPDATE tasks SET status = ${startStatusOf(route)}, situation = NULL, finished_at = NULL, updated_at = ${NOW},
        data = ${jsonMerge(sql.raw("data"), { route, dispatch: null, errorCode: null, failedSteps: null })}
      WHERE id = ${requestId} AND status IN (${sqlList(CHAT_REOPENABLE_AGENT_STATUSES)})
      RETURNING id`);
    if (reopened.rows.length === 0) return;
    await this.enqueueTurn(tx, requestId, task.userId, next.id, next.job, next.id);
  }

  async find(id: string): Promise<RequestRecord | undefined> {
    const rows = await this.database.all(sql`${REQUEST_SELECT} WHERE e.id = ${id} AND ${REQUEST_FILTER}`, requestRow);
    return (await this.hydrate(rows))[0];
  }

  async list(userId: string, limit: number): Promise<RequestRecord[]> {
    const rows = await this.database.all(
      sql`${REQUEST_SELECT} WHERE e.user_id = ${userId} AND ${REQUEST_FILTER} ORDER BY e.id DESC LIMIT ${limit}`, requestRow);
    return this.hydrate(rows);
  }

  async sessionTurns(userId: string, sessionId: string, limit: number): Promise<RequestRecord[]> {
    const rows = await this.database.all(sql`
      ${REQUEST_SELECT} WHERE e.user_id = ${userId} AND (e.id = ${sessionId} OR s.from_task_id = ${sessionId}) AND ${REQUEST_FILTER}
      ORDER BY e.id DESC LIMIT ${limit}`, requestRow);
    return (await this.hydrate(rows)).reverse();
  }

  async turns(requestId: string): Promise<RequestTurn[]> {
    const [row] = await this.database.all(sql`${REQUEST_SELECT} WHERE e.id = ${requestId} AND e.kind = 'chat' AND ${REQUEST_FILTER}`, requestRow);
    if (!row) return [];
    const entries = (await this.entriesOf([row.id])).get(row.id) ?? [];
    return Promise.all(turnsOf(entries).map(async (turn) => ({
      record: toRequestRecord(row, entries, turn.id),
      steps: await this.steps({ id: requestId, turnId: turn.id }),
      entities: await this.entities({ id: requestId, turnId: turn.id }),
    })));
  }

  async priorTurns(request: TurnRef & Pick<RequestRecord, "userId" | "kind">, limit: number): Promise<PriorTurn[]> {
    if (!isChatKind(request.kind) || !request.turnId) return [];
    const [row] = await this.database.all(sql`
      ${REQUEST_SELECT} WHERE e.id = ${request.id} AND e.user_id = ${request.userId} AND e.kind = 'chat' AND ${REQUEST_FILTER}`, requestRow);
    if (!row) return [];
    const turns = turnsOf((await this.entriesOf([row.id])).get(row.id) ?? []);
    const before = turns.slice(0, Math.max(0, turns.findIndex((turn) => turn.id === request.turnId))).slice(-limit);
    const priorTurns: PriorTurn[] = [];
    for (const turn of before) {
      if (!turn.closed || !turn.message.content) continue;
      const said = turn.entries.filter((entry) => entry.kind === "message" && entry.role === "agent").at(-1)?.content;
      // Quem age pela rota por passos nao escreve resposta: o que ele fez e o que o turno tocou.
      const done = said ? undefined : await this.entities({ id: request.id, turnId: turn.id });
      const answer = said ?? (done && done.length > 0 && turn.closed.data.status === "completed"
        ? `Registros: ${done.map((entity) => `${ACTION[entity.operation]} "${entity.summary.name}"`).join(", ")}`
        : undefined);
      if (answer) priorTurns.push({ prompt: turn.message.content, answer });
    }
    return priorTurns;
  }

  private async hydrate(rows: readonly RequestRow[]): Promise<RequestRecord[]> {
    const entries = await this.entriesOf(rows.map((row) => row.id));
    return rows.map((row) => toRequestRecord(row, entries.get(row.id) ?? []));
  }

  async steps({ id: requestId, turnId }: TurnRef): Promise<StepRecord[]> {
    // Numa conversa os passos sao do turno; um pedido comum nao tem turno e le todos.
    const turn = turnId ?? await this.currentTurnId(this.database, requestId);
    const rows = await this.database.all(sql`
      SELECT s.id AS id, s.status AS status, s.name AS name, s.data AS data, s.started_at AS "startedAt", s.finished_at AS "finishedAt"
      FROM task_task_relation r JOIN tasks s ON s.id = r.to_task_id
      WHERE r.from_task_id = ${requestId} AND r.relation = 'step' AND s.kind = 'step'
        ${turn ? sql`AND s.data->>'turnId' = ${turn}` : sql``}
      ORDER BY s.id`, stepRow);
    const entries = await this.entriesOf(rows.map((row) => row.id));
    return rows.map((row) => toStepRecord(requestId, row, entries.get(row.id) ?? []));
  }

  async entities({ id: requestId, turnId }: TurnRef): Promise<RequestEntityRecord[]> {
    // As relacoes partem dos passos; na voz e no alimento, do proprio pedido. A tarefa que um passo tocou tambem
    // ganha a relacao do pedido: com o mesmo instante, o passo vem antes e vale (`step DESC`). Numa conversa so contam
    // os passos do turno: as relacoes do proprio pedido misturariam os turnos.
    const turn = turnId ?? await this.currentTurnId(this.database, requestId);
    const sources = turn
      ? sql`WITH sources AS (
        SELECT r.to_task_id AS id, 1 AS step FROM task_task_relation r JOIN tasks s ON s.id = r.to_task_id
        WHERE r.from_task_id = ${requestId} AND r.relation = 'step' AND s.data->>'turnId' = ${turn})`
      : sql`WITH sources AS (
        SELECT ${requestId} AS id, 0 AS step
        UNION ALL
        SELECT to_task_id, 1 FROM task_task_relation WHERE from_task_id = ${requestId} AND relation = 'step')`;
    const [touched, finalized] = await Promise.all([
      this.database.all(sql`
        ${sources}
        SELECT sources.id AS "sourceId", sources.step AS step, 'task' AS kind, e.id AS id, r.relation AS relation,
          e.name AS name, e.kind AS "taskKind", e.started_at AS "startedAt", e.estimated_finish_at AS "estimatedFinishAt",
          (e.recurrence_id IS NOT NULL AND NOT e.recurrence_detached) AS series,
          NULL AS "artifactType", NULL AS preview, r.created_at AS "createdAt"
        FROM sources
        JOIN task_task_relation r ON r.from_task_id = sources.id AND r.relation IN ('generates', 'updates', 'deletes')
        JOIN tasks e ON e.id = r.to_task_id
        UNION ALL
        SELECT sources.id, sources.step, 'artifact', a.id, r.relation, a.name, NULL, NULL, NULL, 0, a.type,
          substr(COALESCE(a.data->>'body', a.data->>'description', ''), 1, ${TEXT_PREVIEW_CHARS}), r.created_at
        FROM sources
        JOIN task_artifact_relation r ON r.task_id = sources.id
        JOIN artifacts a ON a.id = r.artifact_id
        ORDER BY "createdAt", step DESC, "sourceId", id`, touchedRow),
      this.database.all(sql`
        ${sources}
        SELECT n.data AS data FROM sources JOIN task_entries n ON n.task_id = sources.id
        WHERE n.kind = 'result' AND n.data->>'type' = 'finalized' ORDER BY n.id`, finalizedRow),
    ]);

    const key = (kind: string, id: string) => `${kind}:${id}`;
    const records = new Map<string, RequestEntityRecord>();
    for (const row of touched) {
      const { kind, id } = row;
      // A mesma entidade tocada por dois passos conta uma vez: vale o primeiro.
      if (records.has(key(kind, id))) continue;
      const summary: EntitySummary = kind === "task"
        ? {
          name: row.name, taskKind: String(row.taskKind),
          ...(row.startedAt ? { startedAt: iso(row.startedAt) } : {}),
          ...(row.estimatedFinishAt ? { estimatedFinishAt: iso(row.estimatedFinishAt) } : {}),
          ...(row.series ? { series: true } : {}),
        }
        : { name: row.name, artifactType: String(row.artifactType), ...(row.preview ? { text: row.preview } : {}) };
      records.set(key(kind, id), {
        requestId, kind, id, stepId: row.sourceId, operation: OPERATION[row.relation] ?? "update",
        // O que o proprio pedido tocou (voz, alimento) nao passa pela finalizacao.
        summary, finalized: !row.step, links: [],
      });
    }
    for (const { data } of finalized) {
      const record = records.get(key(data.entity.kind, data.entity.id));
      if (record) record.finalized = true;
      // A ligacao vale para os dois lados: as duas pontas a enxergam.
      for (const link of data.links ?? []) {
        for (const end of [link.from, link.to]) records.get(key(end.kind, end.id))?.links.push(link);
      }
    }
    return [...records.values()];
  }

  async markStarting({ id: requestId, turnId }: TurnRef): Promise<void> {
    await this.inTransaction(undefined, async (tx) => {
      if (!(await this.isTurnOf(tx, requestId, turnId))) return;
      await tx.execute(sql`
        UPDATE tasks SET status = 'starting', updated_at = ${NOW}
        WHERE id = ${requestId} AND actor = 'agent' AND kind <> 'step' AND status IN ${before("starting")}`);
    });
  }

  async markRunning({ id: requestId, turnId }: TurnRef): Promise<void> {
    await this.inTransaction(undefined, async (tx) => {
      if (!(await this.isTurnOf(tx, requestId, turnId))) return;
      await tx.execute(sql`
        UPDATE tasks SET status = 'running', updated_at = ${NOW}
        WHERE id = ${requestId} AND actor = 'agent' AND kind <> 'step' AND status IN ${before("running")}`);
    });
  }

  /**
   * Quem escreve no pedido em nome de um turno (`turnId`) so o faz enquanto ele e o turno em andamento da conversa: o
   * worker de um turno cancelado, que acorda depois, nao mexe no turno seguinte. Sem `turnId`, sempre.
   */
  private async isTurnOf(executor: Pick<SqlExecutor, "all">, requestId: string, turnId: string | undefined): Promise<boolean> {
    if (!turnId) return true;
    return (await this.turnMarks(executor, requestId)).find((mark) => !mark.closed)?.id === turnId;
  }

  async beginSteps({ id: requestId, turnId }: TurnRef, steps: readonly NewStep[], dispatch?: DispatchRecord): Promise<void> {
    await this.inTransaction(undefined, async (tx) => {
      // Qualquer pedido aberto se desdobra: o status so vira `running` (o que ja roda segue rodando).
      const userId = await this.lockRequest(tx, requestId, OPEN_AGENT_STATUSES);
      if (!userId || !(await this.isTurnOf(tx, requestId, turnId))) return;
      const turn = await this.currentTurnId(tx, requestId);
      await this.insertSteps(tx, requestId, userId, steps, turn);
      await this.recordDispatch(tx, requestId, { status: "running" }, dispatch, steps.length, turn);
    });
  }

  async handToHermes({ id: requestId, turnId }: TurnRef, dispatch: DispatchRecord): Promise<void> {
    await this.inTransaction(undefined, async (tx) => {
      const userId = await this.lockRequest(tx, requestId, agentStatusesBefore("queued"));
      if (!userId || !(await this.isTurnOf(tx, requestId, turnId))) return;
      const turn = await this.currentTurnId(tx, requestId);
      // `queued`: quem o passa a `starting` e a `running` e o job do Hermes, como num pedido que nasce na rota dele.
      await this.recordDispatch(tx, requestId, { status: "queued", route: "hermes" }, dispatch, 0, turn);
      await this.enqueueHandOff(tx, requestId, userId, turn, "hermes", REQUEST_JOBS.hermes);
    });
  }

  async handToModel({ id: requestId, turnId }: TurnRef, dispatch: DispatchRecord, model: ModelSelection): Promise<void> {
    await this.inTransaction(undefined, async (tx) => {
      const userId = await this.lockRequest(tx, requestId, agentStatusesBefore("queued"));
      if (!userId || !(await this.isTurnOf(tx, requestId, turnId))) return;
      const turn = await this.currentTurnId(tx, requestId);
      // `queued`: quem o passa a `starting` e a `running` e o job do modelo, como num pedido que nasce na rota dele.
      await this.recordDispatch(tx, requestId, { status: "queued", route: "model", model }, dispatch, 0, turn);
      await this.enqueueHandOff(tx, requestId, userId, turn, "model", REQUEST_JOBS.model);
    });
  }

  /** O job do Hermes ou do modelo que o despacho entrega: o do turno numa conversa, o do pedido nos demais. */
  private async enqueueHandOff(
    tx: Tx, requestId: string, userId: string, turn: string | undefined, route: "hermes" | "model", kind: string,
  ): Promise<void> {
    if (turn) return this.enqueueTurn(tx, requestId, userId, turn, kind, `${kind}:${turn}`);
    await enqueueJobInTransaction(tx, {
      kind, userId, actorId: userId, taskId: requestId, payload: { requestId }, dedupeKey: `${route}:${requestId}`,
    });
  }

  /** As escolhas do despacho ficam no pedido (com `patch`); as medidas (modelo, latencia), numa entrada de trace. */
  private async recordDispatch(
    tx: Tx,
    requestId: string,
    patch: { status?: "queued" | "running"; route?: "hermes" | "model"; model?: ModelSelection },
    dispatch: DispatchRecord | undefined,
    steps: number,
    turn: string | undefined,
  ): Promise<void> {
    const { model, latencyMs, ...choices } = dispatch ?? {};
    const data = {
      ...(patch.route ? { route: patch.route } : {}),
      ...(patch.model ? { model: patch.model } : {}),
      ...(dispatch ? { dispatch: choices } : {}),
    };
    await tx.execute(sql`
      UPDATE tasks SET status = ${patch.status ?? sql`status`}, updated_at = ${NOW}, data = ${jsonMerge(sql.raw("data"), data)}
      WHERE id = ${requestId}`);
    if (dispatch) {
      await this.append(tx, requestId, {
        kind: "trace",
        data: { stage: "dispatch", ...(model ? { model } : {}), ...(latencyMs !== undefined ? { latencyMs } : {}), steps },
      }, turn);
    }
  }

  /**
   * O dono do pedido; nada se o pedido nao existe ou nao esta num dos status `from`. Sem trava de linha: a transacao
   * `IMMEDIATE` e o escritor unico ja seguram o pedido ate o commit.
   */
  private async lockRequest(tx: Tx, requestId: string, from: readonly AgentTaskStatus[]): Promise<string | undefined> {
    const found = await tx.get(sql`
      SELECT user_id AS "userId" FROM tasks
      WHERE id = ${requestId} AND actor = 'agent' AND kind <> 'step' AND status IN (${sqlList(from)})`, ownerRow);
    return found?.userId;
  }

  private async insertSteps(tx: Tx, requestId: string, userId: string, steps: readonly NewStep[], turn: string | undefined): Promise<void> {
    for (const step of steps) {
      const input = step.input ?? {};
      await insertAgentTask(tx, {
        id: step.id, userId, kind: "step", status: "queued", name: stepLabel(step.agent),
        data: { agent: step.agent, expected: step.expected, ...(turn ? { turnId: turn } : {}) },
        project: { requestId },
      });
      await tx.execute(taskTaskRelation.insert({ fromTaskId: requestId, toTaskId: step.id, relation: "step" }));
      // O insumo e onde o texto do usuario pode aparecer num passo: os candidatos, o retrato do alvo.
      if (Object.keys(input).length > 0) await this.append(tx, step.id, { kind: "input", data: { ...input } });
      await enqueueJobInTransaction(tx, {
        kind: REQUEST_JOBS.step, userId, actorId: userId, taskId: step.id,
        payload: { requestId, stepId: step.id }, dedupeKey: step.id,
      });
    }
  }

  async markStepRunning(stepId: string): Promise<void> {
    await this.database.execute(sql`
      UPDATE tasks SET status = 'running', updated_at = ${NOW},
        started_at = CASE WHEN status = 'queued' THEN ${NOW} ELSE started_at END
      WHERE id = ${stepId} AND kind = 'step' AND status IN ${IN_PROGRESS}`);
  }

  async recordThought(stepId: string, thought: StepThought): Promise<void> {
    await this.append(this.database, stepId, {
      kind: "thought", content: thought.text, data: { at: thought.at, ...(thought.model ? { model: thought.model } : {}) },
    });
  }

  async recordUsage(stepId: string, usage: TokenUsage): Promise<void> {
    await this.append(this.database, stepId, { kind: "trace", data: { stage: "usage", input: usage.input, output: usage.output } });
  }

  async recordStepSuccess(tx: unknown, input: {
    requestId: string;
    stepId: string;
    entities: readonly NewEntity[];
    timings: Record<string, number>;
  }): Promise<void> {
    await this.inTransaction(tx, async (run) => {
      const userId = await this.closeStep(run, input.stepId, "completed", { timings: input.timings });
      // O passo foi cancelado enquanto o agente trabalhava: o erro desfaz as entidades do lote.
      if (!userId) throw new Error("Step is no longer open");
      for (const entity of input.entities) {
        if (entity.kind === "task") {
          // O passo e o pedido apontam para a tarefa: a tarefa mostra o pedido ("criado por", "atualizado
          // por") sem descer pelos passos, e cada pedido que o altera deixa a sua propria relacao.
          const relation = TASK_RELATION[entity.operation];
          await run.execute(sql`
            ${taskTaskRelation.insert([
              { fromTaskId: input.stepId, toTaskId: entity.id, relation },
              { fromTaskId: input.requestId, toTaskId: entity.id, relation },
            ])}
            ON CONFLICT (from_task_id, relation, to_task_id) DO NOTHING`);
        } else {
          await run.execute(sql`
            ${taskArtifactRelation.insert({ taskId: input.stepId, artifactId: entity.id, relation: ARTIFACT_RELATION[entity.operation] })}
            ON CONFLICT (task_id, artifact_id) DO NOTHING`);
        }
      }
      await this.enqueueFinalize(run, input.requestId, input.stepId, userId);
    });
  }

  async recordQueryResult(input: {
    requestId: string;
    stepId: string;
    result: RequestQueryResult;
    timings: Record<string, number>;
  }): Promise<void> {
    await this.inTransaction(undefined, async (tx) => {
      const userId = await this.closeStep(tx, input.stepId, "completed", { timings: input.timings });
      if (!userId) return;
      await this.append(tx, input.stepId, { kind: "result", data: { type: "query", ...input.result } });
      await this.enqueueFinalize(tx, input.requestId, input.stepId, userId);
    });
  }

  async failStep(input: { requestId: string; stepId: string; errorCode: string; timings?: Record<string, number> }): Promise<void> {
    await this.inTransaction(undefined, async (tx) => {
      const userId = await this.closeStep(tx, input.stepId, "failed", { timings: input.timings, errorCode: input.errorCode });
      if (!userId) return;
      await this.enqueueFinalize(tx, input.requestId, input.stepId, userId);
    });
  }

  /** Encerra o passo se ele ainda esta aberto e devolve o dono; os tempos e o codigo de erro vao num trace. */
  private async closeStep(
    tx: Tx,
    stepId: string,
    status: "completed" | "failed",
    detail: { timings?: Record<string, number>; errorCode?: string } = {},
  ): Promise<string | undefined> {
    const closed = await tx.execute(sql`
      UPDATE tasks SET status = ${status}, finished_at = ${NOW}, updated_at = ${NOW},
        data = ${jsonMerge(sql.raw("data"), detail.errorCode ? { errorCode: detail.errorCode } : {})}
      WHERE id = ${stepId} AND kind = 'step' AND status IN ${before(status)}
      RETURNING user_id AS "userId"`, ownerRow);
    const userId = closed.rows[0]?.userId;
    if (userId && (detail.timings || detail.errorCode)) {
      await this.append(tx, stepId, {
        kind: "trace",
        data: { ...(detail.timings ? { timings: detail.timings } : {}), ...(detail.errorCode ? { errorCode: detail.errorCode } : {}) },
      });
    }
    return userId;
  }

  private async enqueueFinalize(tx: Tx, requestId: string, stepId: string, userId: string): Promise<void> {
    await enqueueJobInTransaction(tx, {
      kind: REQUEST_JOBS.finalize, userId, actorId: userId, taskId: stepId,
      payload: { requestId, stepId }, dedupeKey: `finalize:${stepId}`,
      concurrencyKey: finalizeConcurrencyKey(requestId),
    });
  }

  async markFinalized(
    tx: unknown | undefined,
    entity: Pick<RequestEntityRecord, "kind" | "id" | "stepId">,
    links: readonly LinkRecord[],
  ): Promise<void> {
    await this.append((tx as Executor | undefined) ?? this.database, entity.stepId, {
      kind: "result", data: { type: "finalized", entity: { kind: entity.kind, id: entity.id }, links },
    });
  }

  async finish(requestId: string, status: "completed" | "failed" | "interrupted", outcome: RequestOutcome): Promise<void> {
    await this.inTransaction(undefined, (tx) => this.closeRequest(tx, requestId, status, outcome));
  }

  async completeVoice(tx: unknown, input: { requestId: string; taskId: string }): Promise<void> {
    await this.inTransaction(tx, async (run) => {
      await run.execute(taskTaskRelation.insert({ fromTaskId: input.requestId, toTaskId: input.taskId, relation: "generates" }));
      await this.append(run, input.requestId, { kind: "result", data: { type: "voice", taskId: input.taskId } });
      // O pedido foi cancelado enquanto o modelo trabalhava: o erro desfaz a tarefa.
      if (!(await this.closeRequest(run, input.requestId, "completed", {}))) throw new Error("Request is no longer open");
    });
  }

  /**
   * Encerra o pedido se ele ainda esta aberto. Numa conversa encerra o turno (o de `outcome.turnId`, ou o em andamento) e
   * so ele: a tarefa recebe o status do fim dele, e se ha outro turno esperando, ele comeca na mesma transacao. A
   * resposta final e a ultima entrada do turno; depois dela vem a marca do fim.
   */
  private async closeRequest(tx: Tx, requestId: string, status: "completed" | "failed" | "interrupted", outcome: RequestOutcome): Promise<boolean> {
    const task = await tx.get(sql`
      SELECT kind, user_id AS "userId", status FROM tasks WHERE id = ${requestId} AND actor = 'agent' AND kind <> 'step'`, kindRow);
    if (!task) return false;
    let turn: string | undefined;
    if (isChatKind(task.kind)) {
      turn = (await this.turnMarks(tx, requestId)).find((mark) => !mark.closed)?.id;
      if (!turn || (outcome.turnId && outcome.turnId !== turn)) return false;
    }
    const patch = {
      ...(outcome.failedSteps?.length ? { failedSteps: outcome.failedSteps } : {}),
      ...(outcome.errorCode ? { errorCode: outcome.errorCode } : {}),
    };
    const closed = await tx.execute(sql`
      UPDATE tasks SET status = ${status}, situation = ${onCloseSituation(sql`${status}`)}, finished_at = ${NOW}, updated_at = ${NOW},
        data = ${jsonMerge(sql.raw("data"), patch)}
      WHERE id = ${requestId} AND actor = 'agent' AND kind <> 'step' AND status IN ${before(status)}
      RETURNING id, data, status`, closedRow);
    const [now] = closed.rows;
    if (!now) return false;

    if (outcome.trace) {
      // O rastro do Hermes carrega texto (o que ele pensou, o que mandou as ferramentas): cada item e um
      // pensamento. O trace guarda so os numeros e codigos do pedido inteiro.
      const { entries, ...header } = outcome.trace;
      for (const entry of entries) {
        await this.append(tx, requestId, { kind: "thought", content: entry.summary ?? entry.label, data: { trace: entry } }, turn);
      }
      await this.append(tx, requestId, { kind: "trace", data: { stage: "turn", ...header } }, turn);
    }
    if (outcome.thought) await this.append(tx, requestId, { kind: "thought", content: outcome.thought }, turn);
    if (outcome.message) await this.append(tx, requestId, { kind: "message", role: "agent", content: outcome.message }, turn);
    if (turn) {
      await this.endTurn(tx, requestId, turn, now);
      await this.enqueueTitle(tx, requestId, turn, task.userId, status);
      await this.startNextTurnIn(tx, requestId);
    }
    return true;
  }

  /**
   * O titulo da conversa: quando um turno termina com sucesso (qualquer rota, porque todo turno fecha por aqui) e o nome
   * da conversa ainda e o titulo por codigo da primeira mensagem, um job curto pede ao modelo um nome melhor. O turno
   * que falhou ou foi interrompido nao enfileira, e o primeiro que da certo pode ser o segundo ou o terceiro. Depois que
   * o modelo troca o nome, ou que a pessoa da outro, o nome deixa de ser o de codigo e nada mais entra na fila. A chave
   * do job e a conversa: ele entra uma vez so, e se o modelo falhar fica o titulo por codigo. O job nao leva `taskId`:
   * cancelar a conversa nao o cancela, e o progresso de um turno em andamento nao o enxerga.
   */
  private async enqueueTitle(tx: Tx, requestId: string, turn: string, userId: string, status: string): Promise<void> {
    if (status !== "completed") return;
    const first = await tx.get(sql`
      SELECT content FROM task_entries
      WHERE task_id = ${requestId} AND kind = 'message' AND role = 'user' AND data->>'turnId' IS NOT NULL
      ORDER BY id LIMIT 1`, contentRow);
    const task = await tx.get(sql`SELECT name FROM tasks WHERE id = ${requestId}`, nameRow);
    if (!first?.content || !task || task.name !== chatRequestTitleOf(first.content)) return;
    await enqueueJobInTransaction(tx, {
      kind: REQUEST_JOBS.chatTitle, userId, actorId: userId,
      payload: { requestId, turnId: turn, provisional: task.name }, dedupeKey: requestId,
    });
  }

  async retitle(requestId: string, from: string, to: string): Promise<boolean> {
    const changed = await this.database.execute(sql`
      UPDATE tasks SET name = ${to}, updated_at = ${NOW}
      WHERE id = ${requestId} AND actor = 'agent' AND kind = 'chat' AND name = ${from} AND deleted_at IS NULL
      RETURNING id`);
    return changed.rows.length > 0;
  }

  /**
   * A marca do fim do turno: o status, a rota e o que o despacho escolheu, para o turno continuar legivel depois que
   * a tarefa seguir para o proximo (`tasks.data` guarda so o do turno em andamento).
   */
  private async endTurn(tx: Tx, requestId: string, turn: string, task: { status: string | null; data: unknown }): Promise<void> {
    const { route, dispatch, errorCode, failedSteps } = (task.data ?? {}) as Record<string, unknown>;
    await this.append(tx, requestId, {
      kind: "result",
      data: {
        type: "turn", status: task.status,
        ...(route ? { route } : {}), ...(dispatch ? { dispatch } : {}),
        ...(errorCode ? { errorCode } : {}), ...(failedSteps ? { failedSteps } : {}),
      },
    }, turn);
  }

  async cancel(requestId: string): Promise<string[]> {
    return this.inTransaction(undefined, async (tx) => {
      // Numa conversa so o turno em andamento: o resto espera por `startNextTurn`, depois dos jobs cancelados.
      const [turn] = (await this.turnMarks(tx, requestId)).filter((mark) => !mark.closed);
      const cancelled = await tx.execute(sql`
        UPDATE tasks SET status = ${STOPPED_STATUS}, situation = ${onCloseSituation(STOPPED_STATUS)}, finished_at = ${NOW}, updated_at = ${NOW},
          data = ${jsonMerge(sql.raw("data"), { errorCode: "cancelled" satisfies RequestErrorCode })}
        WHERE id = ${requestId} AND actor = 'agent' AND kind <> 'step' AND status IN ${OPEN_REQUEST}
        RETURNING id, data, status`, closedRow);
      const [now] = cancelled.rows;
      if (!now) return [];
      const ofTurn = turn ? sql`AND s.data->>'turnId' = ${turn.id}` : sql``;
      await tx.execute(sql`
        UPDATE tasks AS s SET status = ${STOPPED_STATUS_OF_STEP}, finished_at = ${NOW}, updated_at = ${NOW}
        FROM task_task_relation r
        WHERE r.from_task_id = ${requestId} AND r.relation = 'step' AND r.to_task_id = s.id
          AND s.kind = 'step' AND s.status IN ${IN_PROGRESS} ${ofTurn}`);
      const steps = await tx.all(sql`
        SELECT r.to_task_id AS id FROM task_task_relation r JOIN tasks s ON s.id = r.to_task_id
        WHERE r.from_task_id = ${requestId} AND r.relation = 'step' ${ofTurn}`, idRow);
      if (turn) await this.endTurn(tx, requestId, turn.id, now);
      return [requestId, ...steps.map((row) => row.id)];
    });
  }

  /** Acrescenta uma entrada à tarefa, com o dono dela. Entradas nunca mudam e nao contam como revisao. Numa conversa levam o `turnId`. */
  private async append(
    executor: Executor,
    taskId: string,
    entry: { kind: EntryKind; role?: EntryRole; content?: string; data?: Row },
    turnId?: string,
  ): Promise<void> {
    await executor.execute(sql`
      INSERT INTO task_entries (id, task_id, user_id, kind, role, content, data)
      SELECT ${newOrderedId()}, e.id, e.user_id, ${entry.kind}, ${entry.role ?? null}, ${entry.content ?? null},
        ${sql.json({ ...(entry.data ?? {}), ...(turnId ? { turnId } : {}) })}
      FROM tasks e WHERE e.id = ${taskId}`);
  }

  private async entriesOf(taskIds: readonly string[]): Promise<Map<string, EntryRow[]>> {
    const byTask = new Map<string, EntryRow[]>();
    if (taskIds.length === 0) return byTask;
    const rows = await this.database.all(sql`
      SELECT ${taskEntries.select()} FROM task_entries WHERE task_id IN ${sql.in(taskIds)} ORDER BY id`, taskEntries);
    for (const row of rows) byTask.set(row.taskId, [...(byTask.get(row.taskId) ?? []), row]);
    return byTask;
  }
}

// `tasks_requests_idx`: pedidos do usuario, nunca passos.
const REQUEST_FILTER = sql`e.actor = 'agent' AND e.kind <> 'step' AND e.deleted_at IS NULL`;
const REQUEST_SELECT = sql`
  SELECT e.id AS id, e.user_id AS "userId", e.kind AS kind, e.status AS status, e.situation AS situation, e.name AS name,
    e.data AS data, e.created_at AS "createdAt", e.updated_at AS "updatedAt", e.finished_at AS "finishedAt",
    s.from_task_id AS "sessionId", p.id AS "projectId", p.name AS "projectName", p.personal AS "projectPersonal"
  FROM tasks e
  JOIN projects p ON p.id = e.project_id
  LEFT JOIN task_task_relation s ON s.to_task_id = e.id AND s.relation = 'follow_up'`;

/** Um turno da conversa lido das entradas: a mensagem que o abriu, tudo o que o turno gravou depois e a marca do fim. */
interface TurnEntries {
  id: string;
  message: EntryRow;
  entries: EntryRow[];
  closed?: EntryRow;
}

/** Agrupa as entradas de uma conversa por `turnId`, na ordem em que os turnos foram abertos. */
function turnsOf(entries: readonly EntryRow[]): TurnEntries[] {
  const turns = new Map<string, TurnEntries>();
  for (const entry of entries) {
    const id = entry.data.turnId;
    if (typeof id !== "string") continue;
    const turn = turns.get(id);
    if (!turn) {
      if (entry.kind === "message" && entry.role === "user") turns.set(id, { id, message: entry, entries: [entry] });
      continue;
    }
    turn.entries.push(entry);
    if (entry.kind === "result" && entry.data.type === "turn") turn.closed = entry;
  }
  return [...turns.values()];
}

type RequestData = {
  route?: RequestRoute; context?: RequestScreenContext; target?: RequestTarget; forceFallback?: boolean; model?: ModelSelection;
  dispatch?: DispatchRecord; failedSteps?: FailedStep[]; errorCode?: RequestErrorCode;
  /** So na conversa: "Pular revisao"; ausente vale ligada. */
  skipReview?: boolean;
};

/**
 * O registro de um pedido. Numa conversa, o do turno `wanted` ou, sem ele, o turno em andamento (o mais antigo aberto)
 * ou o ultimo: o que e do turno (mensagem, resposta, rastro, status, erro, rota, despacho) vem das entradas dele e da
 * marca do fim, ou da tarefa quando o turno e o em andamento; o resto (titulo, projeto, modelo, situacao) e da conversa.
 */
function toRequestRecord(row: RequestRow, allEntries: readonly EntryRow[], wanted?: string): RequestRecord {
  let data = (row.data ?? {}) as RequestData;
  const skipReview = data.skipReview !== false;
  let entries = allEntries;
  let status = row.status as RequestRecord["status"];
  let finishedAt: Date | null = row.finishedAt;
  let situation = row.situation;
  let chat: { turnId: string; turnAt: Date } | undefined;

  if (isChatKind(row.kind)) {
    const turns = turnsOf(allEntries);
    const active = turns.find((turn) => !turn.closed);
    const turn = turns.find((candidate) => candidate.id === wanted) ?? active ?? turns.at(-1);
    if (turn) {
      const asked = turn.message.data as { route?: RequestRoute; context?: RequestScreenContext; forceFallback?: boolean };
      const ended = turn.closed?.data as (RequestData & { status?: string }) | undefined;
      const own: RequestData = turn === active ? data : { ...ended, route: ended?.route ?? asked.route };
      data = {
        ...own,
        ...(data.model ? { model: data.model } : {}),
        ...(asked.context ? { context: asked.context } : {}),
        ...(asked.forceFallback ? { forceFallback: true } : {}),
      };
      entries = turn.entries;
      // Um turno que espera atras de outro ainda nao comecou; o que terminou guarda o status do fim.
      status = (ended?.status ?? (turn === active ? row.status : "queued")) as RequestRecord["status"];
      finishedAt = turn.closed?.createdAt ?? null;
      if (turn !== turns.at(-1)) situation = null;
      chat = { turnId: turn.id, turnAt: turn.message.createdAt };
    }
  }

  const messages = entries.filter((entry) => entry.kind === "message");
  const thoughts = entries.filter((entry) => entry.kind === "thought");
  const traces = entries.filter((entry) => entry.kind === "trace");
  const measured = traces.find((entry) => entry.data.stage === "dispatch")?.data as { model?: string; latencyMs?: number } | undefined;
  const turn = traces.filter((entry) => entry.data.stage === "turn").at(-1)?.data as (Omit<AgentTraceDto, "entries"> & { stage?: string }) | undefined;
  const answer = messages.filter((entry) => entry.role === "agent").at(-1)?.content ?? undefined;
  const answerThought = thoughts.filter((entry) => entry.data.trace === undefined).at(-1)?.content ?? undefined;

  let trace: AgentTraceDto | undefined;
  if (turn) {
    const { stage: _stage, ...header } = turn;
    trace = {
      ...header,
      entries: thoughts.flatMap((entry) => (entry.data.trace ? [entry.data.trace as AgentTraceEntryDto] : [])),
    };
  }
  return {
    id: row.id,
    userId: row.userId,
    kind: row.kind as AgentRequestKind,
    route: data.route ?? "steps",
    status,
    title: row.name,
    project: { id: row.projectId, name: row.projectName, personal: row.projectPersonal },
    ...(situation ? { situation: situation as Situation } : {}),
    ...(isChatKind(row.kind) ? { skipReview } : {}),
    prompt: messages.find((entry) => entry.role === "user")?.content ?? "",
    ...(chat ?? {}),
    ...(data.context ? { context: data.context } : {}),
    ...(data.target ? { target: data.target } : {}),
    ...(data.forceFallback ? { forceFallback: true } : {}),
    ...(row.sessionId ? { sessionId: row.sessionId } : {}),
    ...(data.model ? { model: data.model } : {}),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...(finishedAt ? { finishedAt } : {}),
    ...(data.dispatch
      ? { dispatch: { ...data.dispatch, ...(measured?.model ? { model: measured.model } : {}), ...(measured?.latencyMs !== undefined ? { latencyMs: measured.latencyMs } : {}) } }
      : {}),
    failedSteps: data.failedSteps ?? [],
    ...(data.errorCode ? { errorCode: data.errorCode } : {}),
    ...(answer ? { answer } : {}),
    ...(answerThought ? { answerThought } : {}),
    ...(trace ? { trace } : {}),
  };
}

function toStepRecord(requestId: string, row: StepRow, entries: readonly EntryRow[]): StepRecord {
  const data = (row.data ?? {}) as { agent: RequestAgent; expected: StepRecord["expected"]; errorCode?: string };
  const given = entries.find((entry) => entry.kind === "input");
  const input: StepInput = (given?.data ?? {}) as StepInput;
  const thoughts = entries.filter((entry) => entry.kind === "thought").map((entry): StepThought => ({
    text: entry.content ?? "", at: String(entry.data.at ?? ""), ...(entry.data.model ? { model: String(entry.data.model) } : {}),
  }));
  const usages = entries.filter((entry) => entry.kind === "trace" && entry.data.stage === "usage");
  const usage: TokenUsage | undefined = usages.length > 0
    ? { input: usages.reduce((sum, entry) => sum + Number(entry.data.input ?? 0), 0), output: usages.reduce((sum, entry) => sum + Number(entry.data.output ?? 0), 0) }
    : undefined;
  const timings = entries.filter((entry) => entry.kind === "trace" && entry.data.timings).at(-1)?.data.timings as Record<string, number> | undefined;
  const query = entries.find((entry) => entry.kind === "result" && entry.data.type === "query")?.data as
    | (RequestQueryResult & { type?: string })
    | undefined;
  return {
    id: row.id,
    requestId,
    agent: data.agent,
    label: row.name,
    expected: data.expected,
    status: row.status as StepRecord["status"],
    ...(data.errorCode ? { errorCode: data.errorCode } : {}),
    ...(Object.keys(input).length > 0 ? { input } : {}),
    ...(query ? { result: { columns: query.columns, rows: query.rows, truncated: query.truncated } } : {}),
    ...(row.startedAt ? { startedAt: row.startedAt } : {}),
    ...(row.finishedAt ? { finishedAt: row.finishedAt } : {}),
    ...(timings ? { timings } : {}),
    ...(thoughts.length > 0 ? { thoughts } : {}),
    ...(usage ? { usage } : {}),
  };
}
