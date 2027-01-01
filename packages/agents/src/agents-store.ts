import { rowDecoder, sql, type SqliteDatabase, type Tx } from "@repo/sqlite";
import { AgentsRepository } from "./agents-repository";
import { SqliteComposioRequestRepository } from "./composio-requests-repository";
import { SqliteMachineGenerationRepository } from "./machine-generations-repository";
import {
  type ComposioToolkitGuideRecord,
  getToolkitGuideIn,
  insertFirstVisitGuideIn,
  SqliteComposioToolkitGuideRepository,
  ToolkitGuideRefreshLimitError,
  toolkitGuideRefreshAvailableAtIn,
  toolkitGuideRefreshKeyPrefix,
  upsertGeneratingGuideIn,
} from "./composio-toolkit-guides-repository";
import { ConversationsRepository, createConversationIn, type NewConversation, prepareConversation } from "./conversations-repository";
import { ThreadsRepository } from "./threads-repository";
import { type EnqueuedRun, type EnqueueRunInput, enqueueInTransaction, refuseInTransaction } from "./enqueue";
import { FREE_LIMIT_CODE, freeLimitMessage } from "./free-usage";
import { freeRefusalIn, UsageRepository, type UsageReservation } from "./usage-repository";
import { ConversationNotFoundError } from "./errors";
import { RunEventsRepository } from "./events-repository";
import { JobsRepository } from "./jobs-repository";
import { SqliteFreeOfferRepository } from "./free-offer-repository";
import { SqliteProviderCatalogRepository } from "./provider-catalog-repository";
import type { AgentRun } from "./records";
import { getRunIn } from "./run-insert";
import { RunLogsRepository } from "./run-logs-repository";
import { SchedulesRepository } from "./schedules-repository";
import {
  type RecordedRun,
  type RecordRunInput,
  RunsRepository,
  type SettledRun,
  type SettleRunInput,
} from "./runs-repository";
import { createStoreContext, type StoreContext, type StoreOptions } from "./store-context";
import { conversationsTable } from "./tables";

/** O tipo da execucao de um turno de conversa. */
export const DEFAULT_TURN_KIND = "chat-turn";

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
  /** O registro de uso do turno (ver `EnqueueRunInput.usage`). */
  usage?: UsageReservation;
  /**
   * O turno que o proprio sistema abre para continuar esta execucao: so ela deixa de aguardar, e nao a pergunta de outro turno.
   * Sem o campo (a mensagem da pessoa), toda execucao da conversa que aguardava fecha; com `null`, nenhuma.
   */
  closes?: string | null;
  /** Sem vaga gratis, o turno nasce recusado com o motivo, em vez de `FreeLimitReachedError`. */
  refuseOverFreeLimit?: boolean;
  /** A execucao cuja pergunta o turno responde (ver `EnqueueRunInput.answers`). */
  answers?: string;
}

/** O pedido atomico de geracao do guia inicial de um servico do Composio. */
export interface EnqueueToolkitGuideInput {
  userId: string;
  toolkitSlug: string;
  /**
   * `"first-visit"`: so abre a geracao se ainda nao existir linha em `composio_toolkit_guides`; `"refresh"`: reinicia se nao
   * houver run ativo, dentro do limite da semana (`ToolkitGuideRefreshLimitError` quando passa).
   */
  mode: "first-visit" | "refresh";
}

export interface EnqueuedToolkitGuide {
  guide: ComposioToolkitGuideRecord;
  /** Presente quando esta chamada criou a execucao e o job; ausente quando reaproveitou geracao/cache existente. */
  run?: AgentRun;
  created: boolean;
}

/** O banco dos agentes: os repositorios sobre um `SqliteDatabase` (o escritor unico do `agents.db`). */
export class AgentsStore {
  readonly agents: AgentsRepository;
  readonly runs: RunsRepository;
  /**
   * O log da execucao. O nome e neutro de proposito: a API e os contratos dizem "atualizacao", e a palavra do log (o tipo
   * do repositorio) fica so dentro de `packages/agents`.
   */
  readonly log: RunEventsRepository;
  readonly jobs: JobsRepository;
  readonly conversations: ConversationsRepository;
  /** As threads: o fio de execucoes que a pessoa revisa, reserva ou finaliza (ADR 0045). */
  readonly threads: ThreadsRepository;
  /** O log por fluxo de bytes (o das etapas do deploy), distinto do log de atualizacoes (`log`). */
  readonly runLogs: RunLogsRepository;
  /** As tarefas agendadas: o agendamento de um agente e a execucao de cada vez. */
  readonly schedules: SchedulesRepository;
  /** Cache compartilhado dos guias iniciais de conexoes do Composio. */
  readonly toolkitGuides: SqliteComposioToolkitGuideRepository;
  /** O registro de uso dos pedidos ao agente (spec #436). */
  readonly usage: UsageRepository;
  /** O retrato dos provedores de modelos: o worker publica, a API le (spec #434). */
  readonly providerCatalog: SqliteProviderCatalogRepository;
  readonly freeOffer: SqliteFreeOfferRepository;
  readonly composioRequests: SqliteComposioRequestRepository;
  /** O que o worker pede aos modelos do computador da pessoa (ADR 0107). */
  readonly machineGenerations: SqliteMachineGenerationRepository;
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
    this.log = new RunEventsRepository(this.context);
    this.jobs = new JobsRepository(this.context);
    this.conversations = new ConversationsRepository(this.context);
    this.threads = new ThreadsRepository(this.context);
    this.runLogs = new RunLogsRepository(this.context);
    this.schedules = new SchedulesRepository(this.context);
    this.toolkitGuides = new SqliteComposioToolkitGuideRepository(this.context);
    this.usage = new UsageRepository(this.context);
    this.providerCatalog = new SqliteProviderCatalogRepository(database);
    this.freeOffer = new SqliteFreeOfferRepository(database);
    this.composioRequests = new SqliteComposioRequestRepository(database);
    this.machineGenerations = new SqliteMachineGenerationRepository(database);
  }

  /**
   * Cria a execucao e o job que a roda numa transacao so; com `dedupeKey` ou `externalKey` repetida, devolve a que ja
   * existe.
   */
  async enqueueRun(input: EnqueueRunInput): Promise<EnqueuedRun> {
    const fallbackProjectId = await this.fallbackProject(input);
    return this.database.transaction((tx) => enqueueInTransaction(tx, this.context, { ...input, fallbackProjectId }));
  }

  /**
   * Enfileira um turno da conversa: uma execucao (`kind` `chat-turn`) com o projeto da conversa, `concurrency_key` =
   * id da conversa (os turnos dela rodam um por vez, na ordem) e `dedupe_key` = `turnId`. Toca a conversa. A conversa
   * que nao existe ou e de outro usuario e `ConversationNotFoundError`.
   */
  async enqueueTurn(conversationId: string, input: EnqueueTurnInput): Promise<EnqueuedRun> {
    return this.database.transaction((tx) => this.enqueueTurnIn(tx, conversationId, input));
  }

  /**
   * A conversa nova (ou a da mesma identidade externa) e o primeiro turno numa transacao so: o turno recusado (sem vaga
   * gratis) nao deixa conversa vazia.
   */
  async openTurn(conversation: NewConversation, input: EnqueueTurnInput): Promise<EnqueuedRun> {
    const prepared = await prepareConversation(this.context, conversation);
    return this.database.transaction(async (tx) => {
      const opened = await createConversationIn(tx, this.context, prepared);
      return this.enqueueTurnIn(tx, opened.conversation.id, input);
    });
  }

  private async enqueueTurnIn(tx: Tx, conversationId: string, input: EnqueueTurnInput): Promise<EnqueuedRun> {
    const { now } = this.context;
    const conversation = await tx.get(
      sql`SELECT project_id AS "projectId" FROM agent_conversations WHERE id = ${conversationId} AND user_id = ${input.userId}`,
      rowDecoder({ projectId: conversationsTable.columns.projectId }),
    );
    if (!conversation) throw new ConversationNotFoundError(conversationId);
    const refusal = input.refuseOverFreeLimit && input.usage ? await freeRefusalIn(tx, input.userId, input.usage) : undefined;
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
      usage: refusal ? undefined : input.usage,
      answers: input.answers,
    });
    if (enqueued.created) {
      // A mensagem e a resposta a pergunta que o agente fez (ADR 0046): a execucao que perguntou fecha concluida, no instante
      // em que parou (nao no da resposta, que e outro tempo da conversa), e a thread passa a mostrar a execucao nova.
      if (input.closes !== null) {
        await tx.execute(
          sql`UPDATE agent_runs SET status = 'succeeded', finished_at = updated_at
            WHERE conversation_id = ${conversationId} AND user_id = ${input.userId} AND status = 'awaiting_user' AND id <> ${enqueued.run.id}
              ${input.closes === undefined ? sql.empty : sql`AND id = ${input.closes}`}`,
        );
      }
      await tx.execute(sql`UPDATE agent_conversations SET updated_at = ${now()} WHERE id = ${conversationId}`);
      // Uma mensagem nova tira a thread da reserva e da fila de finalizadas: a pessoa voltou a ela, e ela volta a esperar revisao.
      await tx.execute(
        sql`UPDATE agent_threads SET situation = 'awaiting_review', updated_at = ${now()}
          WHERE id = ${conversationId} AND user_id = ${input.userId} AND situation IN ('reserved', 'finished')`,
      );
    }
    if (!refusal || !enqueued.created) return enqueued;
    return refuseInTransaction(tx, enqueued, `${FREE_LIMIT_CODE}: ${freeLimitMessage(refusal.limit)}`, now());
  }

  /** A execucao que aguardava a pessoa e nao tem mais o que esperar fecha concluida, no instante em que parou. */
  async closeAwaiting(runId: string, userId: string): Promise<void> {
    await this.database.transaction((tx) =>
      tx.execute(sql`UPDATE agent_runs SET status = 'succeeded', finished_at = updated_at WHERE id = ${runId} AND user_id = ${userId} AND status = 'awaiting_user'`));
  }

  /** Grava uma execucao relatada de fora, sem job; idempotente por `externalKey` (ver `RunsRepository.record`). */
  async recordRun(input: RecordRunInput): Promise<RecordedRun> {
    return this.runs.record({ ...input, fallbackProjectId: await this.fallbackProject(input) });
  }

  /** O projeto padrao, so quando a execucao pode abrir uma thread sem projeto (nao tem projeto, thread nem conversa). */
  private async fallbackProject(input: { userId: string; projectId?: string; threadId?: string; conversationId?: string }): Promise<string | undefined> {
    const needed = input.projectId === undefined && input.threadId === undefined && input.conversationId === undefined;
    return needed ? await this.context.defaultProject?.(input.userId) : undefined;
  }

  /** Fecha uma execucao sem job, uma vez (ver `RunsRepository.settle`). */
  settleRun(runId: string, input: SettleRunInput, options: { userId?: string } = {}): Promise<SettledRun | undefined> {
    return this.runs.settle(runId, input, options);
  }

  /**
   * Cria a execucao + job `toolkit-guide` e grava `composio_toolkit_guides` (`status = 'generating'`, `run_id = run.id`)
   * na mesma transacao SQLite, impedindo que o worker em outro processo reserve o job antes do `run_id` estar persistido.
   */
  async enqueueToolkitGuide(input: EnqueueToolkitGuideInput): Promise<EnqueuedToolkitGuide> {
    const slug = input.toolkitSlug.trim().toLowerCase();
    if (!slug) throw new Error("Toolkit slug is required");
    const fallbackProjectId = await this.fallbackProject({ userId: input.userId });
    const { now, newId } = this.context;
    return this.database.transaction(async (tx) => {
      const existing = await getToolkitGuideIn(tx, slug);
      if (input.mode === "first-visit") {
        if (existing) return { guide: existing, created: false };
      } else if (existing?.status === "generating" && existing.runId) {
        const activeRun = await getRunIn(tx, existing.runId);
        if (activeRun && (activeRun.status === "queued" || activeRun.status === "running")) {
          return { guide: existing, created: false };
        }
      }
      if (input.mode === "refresh") {
        // Dentro da transacao que enfileira: dois pedidos ao mesmo tempo nao passam os dois do limite.
        const availableAt = await toolkitGuideRefreshAvailableAtIn(tx, slug, now());
        if (availableAt) throw new ToolkitGuideRefreshLimitError(availableAt);
      }

      const dedupeKey =
        input.mode === "first-visit"
          ? `toolkit-guide:${slug}:${newId()}`
          : `${toolkitGuideRefreshKeyPrefix(slug)}${newId()}`;
      const enqueued = await enqueueInTransaction(tx, this.context, {
        userId: input.userId,
        kind: "toolkit-guide",
        payload: { toolkitSlug: slug },
        dedupeKey,
        // O primeiro guia nasce de abrir a tela, ninguem o pediu: e do sistema. Atualizar e um pedido da pessoa.
        systemOwned: input.mode === "first-visit",
        fallbackProjectId,
      });
      const at = now();
      const guide =
        input.mode === "first-visit"
          ? await insertFirstVisitGuideIn(tx, slug, enqueued.run.id, at)
          : await upsertGeneratingGuideIn(tx, slug, enqueued.run.id, at);
      return { guide, run: enqueued.run, created: true };
    });
  }
}
