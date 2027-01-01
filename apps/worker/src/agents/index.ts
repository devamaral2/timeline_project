import { maskLogPatterns } from "@repo/runtime";
import { maskSecrets } from "@repo/sanitizer";
import type { AgentWorkerOptions, JobHandler } from "@repo/agents";
import { createUsageReservation } from "@repo/agents/catalog";
import { type AgentsStore, createFoodGenerationRuns } from "@repo/agents/store";
import { AgentWorkspace } from "@repo/domain";
import {
  SqliteArtifactRepository,
  SqliteCustomTypeRepository,
  SqliteEntityBatchWriter,
  SqlitePersonAgentStore,
  SqliteProjectQuery,
  SqliteRecurrenceRepository,
  SqliteTaskCardQuery,
  SqliteTaskRepository,
  SqliteTranscriptionRequestPlanner,
  SqliteVaultKeyStore,
  SqliteWorkoutCatalog,
  SqliteWriteRequestStore,
  useFoodGenerationRuns,
} from "@repo/domain/persistence";
import type { ChoiceCompletion, SchemaCompletion } from "@repo/routing";
import type { LogSink } from "@repo/runtime";
import type { SqliteDatabase } from "@repo/sqlite";
import type { VaultKeyring } from "@repo/vault/open";
import type { WorkerContext } from "../runtime/worker-runtime";
import { AGENT_FILE_EDIT_KIND, createAgentFileEditHandler } from "./agent-file-edit/agent-file-edit";
import { createAgentJobsFeature } from "./agent-jobs/agent-jobs";
import type { IsAdmin } from "./auth-internal/admin-check";
import { CHAT_TURN_KIND, type ChatTurnHandlerOptions, createChatTurnHandler } from "./chat-turn/chat-turn";
import { createConnectionsFeature } from "./connections/connections";
import { createPersonGateways, type PersonGateways } from "./connections/person-gateways";
import { createEntityEditHandler, ENTITY_EDIT_KIND } from "./entity-edit/entity-edit";
import { createFoodGenerationHandler, FOOD_GENERATION_KIND } from "./food-generation/food-generation";
import { createDomainDocumentWriter } from "./format-transcription/document-writer";
import { createFormatTranscriptionHandler, TRANSCRIPTION_FORMAT_KIND } from "./format-transcription/format-transcription";
import { createApprovedWrites } from "./external-writes/executor";
import type { FreeUsageOptions } from "./free-usage/free-run";
import { createGeneralAgentHandler, GENERAL_AGENT_KIND } from "./general-agent/general-agent";
import { createPersonModels, modelStateSources, type PersonModels } from "./model-choice/person-models";
import { createFreeOfferFeature } from "./free-offer/free-offer";
import { createProviderCatalogFeature } from "./provider-catalog/provider-catalog";
import { createPendingFoodsFeature } from "./reported-runs/food/pending-foods";
import { createLocalChatTurnsFeature } from "./reported-runs/local-chat/local-chat-turns";
import { createAbandonedGenerationsFeature } from "./machine-models/abandoned-generations";
import { createReportedRunsFeature } from "./reported-runs/reported-runs";
import { createExpiredLeasesFeature } from "./reported-runs/transcription/expired-leases";
import { createPlacingRunsFeature } from "./reported-runs/transcription/placing-runs";
import { createSavedContentFeature } from "./reported-runs/transcription/saved-content";
import { createTranscriptionRunsPort } from "./reported-runs/transcription/transcription-runs-port";
import { createRunKeys } from "./run-keys/run-keys";
import { createScheduledRunHandler, SCHEDULED_RUN_KIND } from "./scheduled-tasks/scheduled-run";
import { createScheduledTasksFeature, type ScheduledTasksFeatureOptions } from "./scheduled-tasks/scheduled-tasks";
import { createToolkitGuideHandler, TOOLKIT_GUIDE_KIND } from "./toolkit-guide/toolkit-guide";
import { createPlaceResolver, photonPlaceSearch } from "./voice/places";
import { createVoiceHandler, VOICE_KIND } from "./voice/voice";

export interface AgentsContextOptions {
  /** O `agents.db`, aberto ja migrado. */
  store: AgentsStore;
  /** O `app.db`, aberto ja migrado: a capability de dominio dos agentes escreve nele. */
  appDatabase: SqliteDatabase;
  logger: LogSink;
  pollMs?: number;
  concurrency?: number;
  /** O sinal de vida do laco de jobs (ver `createAgentJobsFeature`). */
  aliveFile?: string;
  /** Quem conta ao auth que uma execucao parou (`run-token/run-stop-notice`, ADR 0087); sem a porta interna, ninguem. */
  onRunStopped?: AgentWorkerOptions["onRunStopped"];
  /** De quanto em quanto tempo a varredura das execucoes relatadas de fora roda (padrao: um minuto). */
  reportedRunsSweepMs?: number;
  /** So dos testes: quem decide e resolve o modelo de cada pessoa. O padrao e o catalogo publicado e o vault (spec #434). */
  models?: PersonModels;
  /** Handlers de outros fluxos de IA, que entram ao lado dos do contexto. */
  handlers?: Readonly<Record<string, JobHandler>>;
  /** O ambiente do agente geral com papeis (papeis, skills, MCPs externos, MCP do app), lido na partida; sem ele, so papeis e skills. */
  generalAgent?: ChatTurnHandlerOptions["generalAgent"];
  /** Os destinos e provedores do turno de conversa (`chat-turn/`); o padrao sao os de producao. */
  chatTurn?: Pick<ChatTurnHandlerOptions, "destinations" | "providers" | "resolveDestination" | "models">;
  /** A varredura das tarefas agendadas (`scheduled-tasks/`): de quanto em quanto tempo e com que relogio. */
  scheduled?: Pick<ScheduledTasksFeatureOptions, "sweepMs" | "clock">;
  /** O modelo barato na nuvem (`free-model/`), com a chave que a config leu. Sem ele, o conteudo de fora fica retido. */
  freeModel?: ChoiceCompletion;
  /** O mesmo modelo na forma do esquema: o caminho rapido do banco no turno de conversa. */
  freeSchema?: SchemaCompletion;
  /** O uso gratis (spec #436): a chave do app que a config leu, para as execucoes registradas como gratis. */
  freeUsage?: FreeUsageOptions;
  /** A pergunta ao auth "esta pessoa e administradora agora?" (`auth-internal/admin-check`): so quem administra edita skills e agentes (#461). Sem ela, ninguem edita. */
  isAdmin?: IsAdmin;
  /** O chaveiro do vault (ADR 0066), que `takeVaultKeyring` montou: com ele a execucao usa as chaves de quem a pediu. */
  vaultKeyring?: VaultKeyring;
  /** O gateway do Composio com a chave de cada pessoa (Conexoes e `toolkit-guide`); os testes passam um de mentira. */
  connections?: PersonGateways;
}

/** Quem decide o registro de uso das execucoes que o worker cria (spec #436). */
const usageReservationOf = (options: AgentsContextOptions) =>
  createUsageReservation(modelStateSources(options.store, options.appDatabase), options.freeUsage?.settings, { isAdmin: options.freeUsage?.isAdmin });

/** Os handlers, um por tipo de execucao: e por este mapa que o teste do uso gratis percorre os pontos que chamam um modelo. */
export function createAgentHandlers(options: AgentsContextOptions): Readonly<Record<string, JobHandler>> {
  const reserve = usageReservationOf(options);
  const artifacts = new SqliteArtifactRepository(options.appDatabase);
  const taskCards = new SqliteTaskCardQuery(options.appDatabase);
  const recurrences = new SqliteRecurrenceRepository(options.appDatabase);
  const openKeys = createRunKeys({ store: new SqliteVaultKeyStore(options.appDatabase), keyring: options.vaultKeyring, logger: options.logger });
  const connections = options.connections ?? createPersonGateways();
  // O modelo de tudo o que roda em nome de alguem: o padrao da pessoa, com a chave dela (spec #434).
  const models = options.models ?? createPersonModels(modelStateSources(options.store, options.appDatabase));
  const workspace = new AgentWorkspace({
    tasks: new SqliteTaskRepository(options.appDatabase),
    artifacts,
    taskCards,
    projects: new SqliteProjectQuery(options.appDatabase),
    recurrences,
    customTypes: new SqliteCustomTypeRepository(options.appDatabase),
    workouts: new SqliteWorkoutCatalog(options.appDatabase),
    transcriptions: new SqliteTranscriptionRequestPlanner({ runs: createTranscriptionRunsPort(options.store, reserve), taskCards, artifacts, recurrences }),
    batchWriter: new SqliteEntityBatchWriter(options.appDatabase),
    places: createPlaceResolver({ search: photonPlaceSearch() }),
  });
  const person = { models, openKeys, freeUsage: options.freeUsage, freeModel: options.freeModel };
  return {
    [GENERAL_AGENT_KIND]: createGeneralAgentHandler({ workspace, ...person }),
    [TRANSCRIPTION_FORMAT_KIND]: createFormatTranscriptionHandler({ writer: createDomainDocumentWriter({ appDatabase: options.appDatabase }), ...person }),
    [CHAT_TURN_KIND]: createChatTurnHandler({ workspace, appDatabase: options.appDatabase, generalAgent: options.generalAgent, freeModel: options.freeModel, freeSchema: options.freeSchema, freeUsage: options.freeUsage, openKeys, models: options.models, ...options.chatTurn }),
    [VOICE_KIND]: createVoiceHandler({ appDatabase: options.appDatabase, places: createPlaceResolver({ search: photonPlaceSearch() }), ...person }),
    [ENTITY_EDIT_KIND]: createEntityEditHandler({ appDatabase: options.appDatabase, places: createPlaceResolver({ search: photonPlaceSearch() }), ...person }),
    [AGENT_FILE_EDIT_KIND]: createAgentFileEditHandler({ appDatabase: options.appDatabase, isAdmin: options.isAdmin, ...person }),
    [FOOD_GENERATION_KIND]: createFoodGenerationHandler({ appDatabase: options.appDatabase, reserve, ...person }),
    [SCHEDULED_RUN_KIND]: createScheduledRunHandler({ workspace, ...person, generalAgent: options.generalAgent, writeRequests: new SqliteWriteRequestStore(options.appDatabase), personAgents: new SqlitePersonAgentStore(options.appDatabase) }),
    [TOOLKIT_GUIDE_KIND]: createToolkitGuideHandler({ ...person, gateways: connections }),
    ...options.handlers,
  };
}

/**
 * O contexto `agents`: os fluxos de IA, sobre `packages/agents` e o `agents.db`. O laco que pega os jobs e o handler de cada
 * fluxo (uma pasta por feature): hoje o agente geral, que compoe a capability de dominio sobre `app.db`.
 */
export function createAgentsContext(options: AgentsContextOptions): WorkerContext {
  // Toda linha de log deste processo sai sem os segredos de formato conhecido.
  maskLogPatterns(maskSecrets);
  // Todo alimento que nasce pendente neste `app.db` (apply_changes, fala, edicao, serie) abre a execucao `food-generation` depois do commit.
  useFoodGenerationRuns(options.appDatabase, createFoodGenerationRuns(options.store), (error) =>
    options.logger.warn(`A execucao food-generation nao foi aberta (a varredura repara): ${error instanceof Error ? error.message : String(error)}`),
  );
  const openKeys = createRunKeys({ store: new SqliteVaultKeyStore(options.appDatabase), keyring: options.vaultKeyring, logger: options.logger });
  const connections = options.connections ?? createPersonGateways();
  const reserve = usageReservationOf(options);
  return {
    name: "agents",
    features: [
      // Antes das execucoes: a decisao do modelo le o catalogo publicado.
      createProviderCatalogFeature({ store: options.store, logger: options.logger }),
      createFreeOfferFeature({ store: options.store, settings: options.freeUsage?.settings, logger: options.logger }),
      createAgentJobsFeature({
        store: options.store,
        handlers: createAgentHandlers({ ...options, connections }),
        logger: options.logger,
        pollMs: options.pollMs,
        concurrency: options.concurrency,
        aliveFile: options.aliveFile,
        onRunStopped: options.onRunStopped,
      }),
      createConnectionsFeature({ requests: options.store.composioRequests, openKeys, gateways: connections, keyring: options.vaultKeyring, logger: options.logger }),
      // O que a pessoa aprovou num cartao (ADR 0095): fora da fila de jobs, porque nao passa pelo modelo.
      createApprovedWrites({
        requests: new SqliteWriteRequestStore(options.appDatabase), store: options.store, openKeys, servers: options.generalAgent?.mcp?.specs ?? new Map(), logger: options.logger,
        reserve, githubApiUrl: options.generalAgent?.externalWrites?.githubApiUrl,
      }),
      createReportedRunsFeature({ store: options.store, logger: options.logger, intervalMs: options.reportedRunsSweepMs }),
      createPendingFoodsFeature({ store: options.store, appDatabase: options.appDatabase, logger: options.logger, intervalMs: options.reportedRunsSweepMs }),
      createSavedContentFeature({ store: options.store, logger: options.logger, intervalMs: options.reportedRunsSweepMs }),
      createPlacingRunsFeature({ store: options.store, logger: options.logger, intervalMs: options.reportedRunsSweepMs }),
      createExpiredLeasesFeature({
        store: options.store, writer: createDomainDocumentWriter({ appDatabase: options.appDatabase }), logger: options.logger, intervalMs: options.reportedRunsSweepMs,
      }),
      createLocalChatTurnsFeature({ store: options.store, logger: options.logger }),
      createAbandonedGenerationsFeature({ store: options.store, logger: options.logger }),
      createScheduledTasksFeature({ store: options.store, logger: options.logger, usageFor: (userId) => reserve({ userId }), ...options.scheduled }),
    ],
  };
}
