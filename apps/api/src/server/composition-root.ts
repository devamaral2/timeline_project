import type { FastifyInstance } from "fastify";
import { AgentFilesService } from "@repo/agent-files";
import { AgentWorkspace, listMachines } from "@repo/domain";
import { loadVaultPublicKey, VaultError, type VaultPublicKey } from "@repo/vault/seal";
import { ArtifactBuilder } from "../api-core/artifacts/services/artifact-builder.service";
import { unavailableLocalChats } from "../api-core/local-chat/unavailable-local-chats";
import { MaterializeRecurrencesUseCase } from "../api-core/recurrences/materialize-recurrences.usecase";
import { CreateTaskUseCase } from "../api-core/tasks/create-task.usecase";
import { requestClock } from "../api-core/tasks/request-clock";
import { TranscriptionWorkerUseCase } from "../api-core/transcription/transcription-worker.usecase";
import { Logger, maskLogPatterns, type LogSink } from "@repo/runtime";
import { maskSecrets } from "@repo/sanitizer";
import type { AuthPublicKeys } from "@repo/runtime/auth-badge";
import { getDatabaseEnv, getServerEnv, type ServerEnv } from "../config/env";
import { cancelRequestRoute } from "../features/cancel-request/cancel-request.route";
import { createArtifactRoute } from "../features/create-artifact/create-artifact.route";
import { CreateArtifactUseCase } from "../features/create-artifact/create-artifact.usecase";
import { createProjectRoute } from "../features/create-project/create-project.route";
import { getProjectRoute } from "../features/get-project/get-project.route";
import { GetProjectUseCase } from "../features/get-project/get-project.usecase";
import { updateProjectRoute } from "../features/update-project/update-project.route";
import { UpdateProjectUseCase } from "../features/update-project/update-project.usecase";
import { CreateProjectUseCase } from "../features/create-project/create-project.usecase";
import { createRecurrenceRoute } from "../features/create-recurrence/create-recurrence.route";
import { CreateRecurrenceUseCase } from "../features/create-recurrence/create-recurrence.usecase";
import { createTaskRoute } from "../features/create-task/create-task.route";
import { applyAgentChangesRoute } from "../features/apply-agent-changes/apply-agent-changes.route";
import { ApplyAgentChangesUseCase } from "../features/apply-agent-changes/apply-agent-changes.usecase";
import { CreateScheduledTaskUseCase } from "../api-core/scheduled-tasks/create-scheduled-task.usecase";
import { createScheduledTaskRoute } from "../features/create-scheduled-task/create-scheduled-task.route";
import { getScheduledTaskRoute } from "../features/get-scheduled-task/get-scheduled-task.route";
import { GetScheduledTaskUseCase } from "../features/get-scheduled-task/get-scheduled-task.usecase";
import { runScheduledTaskRoute } from "../features/run-scheduled-task/run-scheduled-task.route";
import { activateScheduledTaskRoute } from "../features/activate-scheduled-task/activate-scheduled-task.route";
import { ActivateScheduledTaskUseCase } from "../features/activate-scheduled-task/activate-scheduled-task.usecase";
import { allowExternalWriteRoute, approveExternalWriteRoute, listExternalWritesRoute, rejectExternalWriteRoute } from "../features/external-writes/external-writes.route";
import { listExternalPermissionsRoute, removeExternalPermissionRoute } from "../features/external-permissions/external-permissions.route";
import { ExternalPermissionsUseCase } from "../features/external-permissions/external-permissions.usecase";
import { ExternalWritesUseCase } from "../features/external-writes/external-writes.usecase";
import { RunScheduledTaskUseCase } from "../features/run-scheduled-task/run-scheduled-task.usecase";
import { AgentsStoreScheduledTasks } from "../infrastructure/agents/agents-store-scheduled-tasks";
import { unavailableScheduledTaskStore } from "../api-core/scheduled-tasks/unavailable-scheduled-task-store";
import { listScheduledTasksRoute } from "../features/list-scheduled-tasks/list-scheduled-tasks.route";
import { ListScheduledTasksUseCase } from "../features/list-scheduled-tasks/list-scheduled-tasks.usecase";
import { ScheduledProjects } from "../features/list-scheduled-tasks/scheduled-projects";
import { deleteScheduledTaskRoute } from "../features/delete-scheduled-task/delete-scheduled-task.route";
import { DeleteScheduledTaskUseCase } from "../features/delete-scheduled-task/delete-scheduled-task.usecase";
import { updateScheduledTaskRoute } from "../features/update-scheduled-task/update-scheduled-task.route";
import { UpdateScheduledTaskUseCase } from "../features/update-scheduled-task/update-scheduled-task.usecase";
import { deleteArtifactRoute } from "../features/delete-artifact/delete-artifact.route";
import { DeleteArtifactUseCase } from "../features/delete-artifact/delete-artifact.usecase";
import { deleteRecurrenceRoute } from "../features/delete-recurrence/delete-recurrence.route";
import { DeleteRecurrenceUseCase } from "../features/delete-recurrence/delete-recurrence.usecase";
import { deleteTaskRoute } from "../features/delete-task/delete-task.route";
import { DeleteTaskUseCase } from "../features/delete-task/delete-task.usecase";
import { deliverTranscriptionRoute } from "../features/deliver-transcription/deliver-transcription.route";
import { getArtifactRoute } from "../features/get-artifact/get-artifact.route";
import { GetArtifactUseCase } from "../features/get-artifact/get-artifact.usecase";
import { personProviders } from "../api-core/requests/model-catalog";
import { freeUsageOf, type FreeOfferSources, reserveUsageFromOffer } from "../api-core/requests/free-offer";
import { getFreeUsageRoute } from "../features/free-usage/free-usage.route";
import { getModelOptionsRoute } from "../features/get-model-options/get-model-options.route";
import { getClaudeCodeCommandsRoute } from "../features/get-claude-code-commands/get-claude-code-commands.route";
import { listChatCommandsRoute } from "../features/list-chat-commands/list-chat-commands.route";
import { getRecurrenceRoute } from "../features/get-recurrence/get-recurrence.route";
import { GetRecurrenceUseCase } from "../features/get-recurrence/get-recurrence.usecase";
import { getRequestRoute } from "../features/get-request/get-request.route";
import { getTaskRoute } from "../features/get-task/get-task.route";
import { GetTaskUseCase } from "../features/get-task/get-task.usecase";
import { listAgendaTasksRoute } from "../features/list-agenda-tasks/list-agenda-tasks.route";
import { ListAgendaTasksUseCase } from "../features/list-agenda-tasks/list-agenda-tasks.usecase";
import { listAgentFileBackupsRoute } from "../features/list-agent-file-backups/list-agent-file-backups.route";
import { listAgentFilesRoute } from "../features/list-agent-files/list-agent-files.route";
import { listArtifactsRoute } from "../features/list-artifacts/list-artifacts.route";
import { ListArtifactsUseCase } from "../features/list-artifacts/list-artifacts.usecase";
import { setConversationSkipReviewRoute } from "../features/set-conversation-skip-review/set-conversation-skip-review.route";
import { SetConversationSkipReviewUseCase } from "../features/set-conversation-skip-review/set-conversation-skip-review.usecase";
import { setConversationProjectRoute } from "../features/set-conversation-project/set-conversation-project.route";
import { SetConversationProjectUseCase } from "../features/set-conversation-project/set-conversation-project.usecase";
import { getProjectMarkCatalogRoute } from "../features/get-project-mark-catalog/get-project-mark-catalog.route";
import { GetProjectMarkCatalogUseCase } from "../features/get-project-mark-catalog/get-project-mark-catalog.usecase";
import { listProjectsRoute } from "../features/list-projects/list-projects.route";
import { ListProjectsUseCase } from "../features/list-projects/list-projects.usecase";
import { listRecurrencesRoute } from "../features/list-recurrences/list-recurrences.route";
import { ListRecurrencesUseCase } from "../features/list-recurrences/list-recurrences.usecase";
import { noConversationRuntimeClient } from "../api-core/agent-runs/conversation-runtime-client";
import { DomainRequestAppData } from "../api-core/requests/app-request-data";
import { AgentsStoreSavedContentRuns, unavailableSavedContentRuns } from "../api-core/saved-content/agents-store-saved-content-runs";
import { AgentsStoreDeployRunReports } from "../api-core/deploy-reports/agents-store-deploy-run-reports";
import { unavailableDeployRunReports } from "../api-core/deploy-reports/unavailable-deploy-run-reports";
import { AgentsStoreRequestSource } from "../api-core/requests/compat";
import { AgentRequests } from "../api-core/requests/agent-requests";
import { NO_AGENTS_SOURCE, RequestTargets } from "../api-core/requests/request-targets";
import { listRequestsRoute } from "../features/list-requests/list-requests.route";
import { listTrackedTasksRoute } from "../features/list-tracked-tasks/list-tracked-tasks.route";
import { ListTrackedTasksUseCase } from "../features/list-tracked-tasks/list-tracked-tasks.usecase";
import { CancelTranscriptionUseCase } from "../features/request-transcription/cancel-transcription.usecase";
import { requestTranscriptionRoute } from "../features/request-transcription/request-transcription.route";
import { RequestTranscriptionUseCase } from "../features/request-transcription/request-transcription.usecase";
import { readAgentFileRoute } from "../features/read-agent-file/read-agent-file.route";
import { requestAgentFileEditRoute } from "../features/request-agent-file-edit/request-agent-file-edit.route";
import { restoreAgentFileRoute } from "../features/restore-agent-file/restore-agent-file.route";
import { renewTranscriptionLeaseRoute } from "../features/renew-transcription-lease/renew-transcription-lease.route";
import { reserveTranscriptionRoute } from "../features/reserve-transcription/reserve-transcription.route";
import { saveDailyReadingRoute } from "../features/save-daily-reading/save-daily-reading.route";
import { SaveDailyReadingUseCase } from "../features/save-daily-reading/save-daily-reading.usecase";
import { appendDeployLogRoute } from "../features/append-deploy-log/append-deploy-log.route";
import { AppendDeployLogUseCase } from "../features/append-deploy-log/append-deploy-log.usecase";
import { readDeployLogRoute } from "../features/read-deploy-log/read-deploy-log.route";
import { ReadDeployLogUseCase } from "../features/read-deploy-log/read-deploy-log.usecase";
import { getDeployRunRoute } from "../features/get-deploy-run/get-deploy-run.route";
import { GetDeployRunUseCase } from "../features/get-deploy-run/get-deploy-run.usecase";
import { reportLocalChatRoute } from "../features/report-local-chat/report-local-chat.route";
import { ReportLocalChatUseCase } from "../features/report-local-chat/report-local-chat.usecase";
import { reportDeployRunRoute } from "../features/report-deploy-run/report-deploy-run.route";
import { ReportDeployRunUseCase } from "../features/report-deploy-run/report-deploy-run.usecase";
import { saveSleepNightRoute } from "../features/save-sleep-night/save-sleep-night.route";
import { SaveSleepNightUseCase } from "../features/save-sleep-night/save-sleep-night.usecase";
import { saveWorkoutRoute } from "../features/save-workout/save-workout.route";
import { SaveWorkoutUseCase } from "../features/save-workout/save-workout.usecase";
import { saveWhatsAppSummaryRoute } from "../features/save-whatsapp-summary/save-whatsapp-summary.route";
import { SaveWhatsAppSummaryUseCase } from "../features/save-whatsapp-summary/save-whatsapp-summary.usecase";
import { searchPlacesRoute } from "../features/search-places/search-places.route";
import {
  deleteComposioConnectionRoute,
  getComposioToolkitDetailRoute,
  listComposioConnectionsRoute,
  refreshComposioToolkitGuideRoute,
  searchComposioToolkitsRoute,
  startComposioConnectionRoute,
} from "../features/composio-connections/composio-connections.route";
import {
  DeleteComposioConnectionUseCase,
  GetComposioToolkitDetailUseCase,
  ListComposioConnectionsUseCase,
  RefreshComposioToolkitGuideUseCase,
  SearchComposioToolkitsUseCase,
  StartComposioConnectionUseCase,
} from "../features/composio-connections/composio-connections.usecase";
import { SearchPlacesUseCase } from "../features/search-places/search-places.usecase";
import { getDefaultModelRoute, setDefaultModelRoute } from "../features/default-model/default-model.route";
import { DefaultModelUseCase } from "../features/default-model/default-model.usecase";
import { claudeLocalProblem } from "../features/person-agents/claude-local-problem";
import {
  answerMachineFolderRoute, claimMachineGenerationRoute, listMachineFoldersRoute, listMachinesRoute, openMachineFolderRoute, removeMachineRoute, reportMachineRoute, requestMachineModelRoute, streamMachineOrdersRoute, writeMachineGenerationRoute,
} from "../features/machines/machines.route";
import { MachineFolderRequests } from "../features/machines/machine-folder-requests";
import { MachineFoldersUseCase } from "../features/machines/machine-folders.usecase";
import { listOllamaTagsRoute, searchOllamaModelsRoute } from "../features/ollama-models/ollama-models.route";
import { OllamaModelsUseCase } from "../features/ollama-models/ollama-models.usecase";
import { HttpOllamaLibraryGateway, type OllamaLibraryGateway } from "../infrastructure/ollama/ollama-library.gateway";
import { MachineGenerationsUseCase } from "../features/machines/machine-generations.usecase";
import { MachineOrdersUseCase } from "../features/machines/machine-orders.usecase";
import { MachinesUseCase } from "../features/machines/machines.usecase";
import { createPersonAgentRoute, listPersonAgentsRoute, removePersonAgentRoute, updatePersonAgentRoute } from "../features/person-agents/person-agents.route";
import { PersonAgentsUseCase } from "../features/person-agents/person-agents.usecase";
import {
  createSkillRoute, installSkillRoute, listAvailableSkillsRoute, readRoleFilesRoute, readSkillFilesRoute, removeSkillRoute, updateSkillRoute,
} from "../features/person-skills/person-skills.route";
import { PersonSkillsUseCase } from "../features/person-skills/person-skills.usecase";
import type { SkillRepository } from "../features/person-skills/skill-folder";
import { clearRouterModelRoute, getRouterModelRoute, setRouterModelRoute } from "../features/router-model/router-model.route";
import { RouterModelUseCase } from "../features/router-model/router-model.usecase";
import { listProvidersRoute } from "../features/providers/providers.route";
import { ProvidersUseCase } from "../features/providers/providers.usecase";
import { createCustomProviderRoute, removeCustomProviderRoute, updateCustomProviderRoute } from "../features/custom-providers/custom-providers.route";
import { CustomProvidersUseCase } from "../features/custom-providers/custom-providers.usecase";
import { deleteVaultKeyRoute, listVaultKeysRoute, saveVaultKeyRoute } from "../features/vault-keys/vault-keys.route";
import { VaultKeysUseCase } from "../features/vault-keys/vault-keys.usecase";
import { chooseRepositoryRoute, listChosenRepositoriesRoute, removeRepositoryRoute } from "../features/external-repositories/external-repositories.route";
import { ExternalRepositoriesUseCase } from "../features/external-repositories/external-repositories.usecase";
import { createGithubRepositoryVisibility } from "../infrastructure/github/github-repository-visibility";
import { suggestTagsRoute } from "../features/suggest-tags/suggest-tags.route";
import { SuggestTagsUseCase } from "../features/suggest-tags/suggest-tags.usecase";
import { startEditRequestRoute } from "../features/start-edit-request/start-edit-request.route";
import { startModelRequestRoute } from "../features/start-model-request/start-model-request.route";
import { startRequestRoute } from "../features/start-request/start-request.route";
import { StartChatRequests } from "../api-core/requests/start-chat-requests";
import { startVoiceRequestRoute } from "../features/start-voice-request/start-voice-request.route";
import { StartStandaloneRequests } from "../api-core/requests/start-standalone-requests";
import { noStandaloneRunClient, type StandaloneRunClient } from "../api-core/agent-runs/standalone-run-client";
import { setArtifactBookmarkRoute } from "../features/set-artifact-bookmark/set-artifact-bookmark.route";
import { SetArtifactBookmarkUseCase } from "../features/set-artifact-bookmark/set-artifact-bookmark.usecase";
import { updateArtifactRoute } from "../features/update-artifact/update-artifact.route";
import { UpdateArtifactUseCase } from "../features/update-artifact/update-artifact.usecase";
import { updateRecurrenceRoute } from "../features/update-recurrence/update-recurrence.route";
import { UpdateRecurrenceUseCase } from "../features/update-recurrence/update-recurrence.usecase";
import { updateTaskRoute } from "../features/update-task/update-task.route";
import { UpdateTaskUseCase } from "../features/update-task/update-task.usecase";
import type { ApiDeclaredRoute } from "../http/api-route";
import { createScreenBoxDirectory, type ScreenBoxOptions } from "../api-core/computer/computer-screen-box";
import { getComputerScreenRoute } from "../features/get-computer-screen/get-computer-screen.route";
import { GetComputerScreenUseCase } from "../features/get-computer-screen/get-computer-screen.usecase";
import { attachScreenUpgrade } from "../http/computer-screen/screen-upgrade";
import { AgentRunUpdatesUseCase, type AgentRunUpdatesOptions } from "../api-core/agent-runs/agent-run-updates.usecase";
import type { AgentRuntimeClient } from "../api-core/agent-runs/agent-runtime-client";
import { unavailableAgentRuntimeClient } from "../api-core/agent-runs/unavailable-agent-runtime-client";
import { getThreadRoute } from "../features/get-thread/get-thread.route";
import { listThreadsRoute } from "../features/list-threads/list-threads.route";
import { setThreadSituationRoute } from "../features/set-thread-situation/set-thread-situation.route";
import { ThreadsService } from "../api-core/threads/threads.service";
import { unavailableThreadStore } from "../api-core/threads/unavailable-thread-store";
import { AgentsStoreThreads } from "../infrastructure/agents/agents-store-threads";
import { setAgentRunSituationRoute } from "../features/set-agent-run-situation/set-agent-run-situation.route";
import { SetAgentRunSituationUseCase } from "../features/set-agent-run-situation/set-agent-run-situation.usecase";
import { cancelAgentRunRoute } from "../features/cancel-agent-run/cancel-agent-run.route";
import { CancelAgentRunUseCase } from "../features/cancel-agent-run/cancel-agent-run.usecase";
import { createAgentRunRoute } from "../features/create-agent-run/create-agent-run.route";
import { CreateAgentRunUseCase } from "../features/create-agent-run/create-agent-run.usecase";
import { getAgentRunRoute } from "../features/get-agent-run/get-agent-run.route";
import { GetAgentRunUseCase } from "../features/get-agent-run/get-agent-run.usecase";
import { listAgentRunUpdatesRoute } from "../features/list-agent-run-updates/list-agent-run-updates.route";
import { listAgentRunsRoute } from "../features/list-agent-runs/list-agent-runs.route";
import { ListAgentRunsUseCase } from "../features/list-agent-runs/list-agent-runs.usecase";
import { streamAgentRunUpdatesRoute } from "../features/stream-agent-run-updates/stream-agent-run-updates.route";
import { AgentsStoreRuntimeClient } from "../infrastructure/agents/agents-store.runtime-client";
import { AgentFilesBootstrap } from "../infrastructure/agent-files/agent-files.bootstrap";
import { decideModel, modelDecisionFailure, personCatalog, readModelState } from "@repo/agents/catalog";
import { AgentsStore, agentsCancelPollMs, agentsLeaseMs, createFoodGenerationRuns, openUpToDateAgentsDatabase } from "@repo/agents/store";
import { openUpToDateAppDatabase, SqliteEntityBatchWriter, SqliteTranscriptionRequestPlanner, useFoodGenerationRuns } from "@repo/domain/persistence";
import { SqliteCreatedByRunQuery } from "@repo/domain/persistence";
import { SqliteWorkoutCatalog } from "@repo/domain/persistence";
import { SqliteArtifactTaskLinkQuery } from "@repo/domain/persistence";
import { SqliteArtifactRepository } from "@repo/domain/persistence";
import { openApiDatabase } from "../infrastructure/persistence/database/api-database";
import { SqliteIdempotencyStore } from "@repo/domain/persistence";
import { SqliteProjectMarkCatalogQuery } from "@repo/domain/persistence";
import { SqliteProjectQuery } from "@repo/domain/persistence";
import { SqliteProjectRepository } from "@repo/domain/persistence";
import { SqliteRecurrenceRepository } from "@repo/domain/persistence";
import { SqliteTaskCardQuery } from "@repo/domain/persistence";
import { SqliteTagRepository } from "@repo/domain/persistence";
import { SqliteTaskRepository } from "@repo/domain/persistence";
import { SqliteCustomProviderStore, SqliteMachineStore, SqliteModelPreferenceStore, SqlitePersonAgentStore, SqlitePersonSkillStore, SqliteVaultKeyStore, SqliteWritePermissionStore, SqliteWriteRequestStore } from "@repo/domain/persistence";
import { workerConnections } from "../features/composio-connections/person-connections";
import { GithubSkillRepository } from "../infrastructure/skills/github-skill-repository";
import { WorkerAgentFiles } from "../infrastructure/skills/worker-agent-files";
import { PhotonPlaceSearchGateway } from "../infrastructure/places/photon-place-search.gateway";
import { AgentsStoreLocalChats } from "../infrastructure/agents/agents-store-local-chats";
import { unavailableFoodGenerationRuns } from "../api-core/requests/unavailable-food-generation-runs";
import { AgentsStoreTranscriptionRuns, createTranscriptionRunsPort, unavailableTranscriptionRuns } from "../api-core/transcription/agents-store-transcription-runs";
import { createAgentFiles, createDailyReading } from "./shared-services";
import { assertDeclaredOperations } from "./declared-operations";
import { createFastifyInstance, registerApiRoutes, registerDocumentation } from "./route-registrar";
import { createRuntimeLifecycle } from "./runtime-lifecycle";

export interface ApiRuntime {
  /** A instancia unica do Fastify para este processo. */
  fastify: FastifyInstance;
  /** As operacoes registradas, na mesma ordem da declaracao. */
  routes: readonly ApiDeclaredRoute[];
  /**
   * O `agents.db` (so quando `agentsDatabasePath` foi dado): a API o abre ja migrado, e as rotas de `agent-runs` criam e
   * acompanham as execucoes dos agentes por ele, atras do `AgentRuntimeClient`.
   */
  agents?: AgentsStore;
  /** O servico unico das skills e agentes como arquivos (ADR 0005). */
  agentFiles: AgentFilesService;
  /** O bootstrap unico que inicia e encerra os watchers dos arquivos. */
  agentFilesBootstrap: AgentFilesBootstrap;
  /** Registra os handlers, inicia os recursos, deixa o servidor pronto e comeca o polling. */
  start(): Promise<void>;
  /** Para o trabalho, espera o que roda e fecha os recursos na ordem inversa. */
  close(): Promise<void>;
}

export interface CreateApiRuntimeOptions {
  /**
   * As chaves publicas do auth (o JWKS dele), com que o cracha de cada pedido e conferido (ADR 0070). Sem elas nao ha como saber
   * quem pede, entao a API nao sobe; os testes dao as de um auth de mentira.
   */
  authKeys: AuthPublicKeys;
  /** O relogio (ms) com que o cracha e conferido; so os testes que movem o tempo junto com o do auth o trocam. */
  badgeClock?: () => number;
  /** O arquivo SQLite da API (ADR 0024). Sem valor, usa `API_DATABASE_PATH` do ambiente. */
  databasePath?: string;
  /**
   * `migrate` (padrao: os testes e o `pnpm db:migrate`) abre o arquivo e aplica as migrations pendentes; `existing` e
   * o do container: o `initContainer` do pod ja migrou, e a API recusa o arquivo que nao existe ou tem migration pendente.
   */
  databaseMode?: "migrate" | "existing";
  /** O `agents.db` (migrado antes, por `scripts/db/migrate.cjs`). Sem valor, a API nao o abre e as rotas de `agent-runs` respondem 503. */
  agentsDatabasePath?: string;
  /** O ritmo do stream das atualizacoes de uma execucao; os testes o aceleram. */
  agentRunUpdates?: AgentRunUpdatesOptions;
  /** Silencia a saida nos testes. */
  logger?: LogSink;
  bodyLimit?: number;
  /** A API do GitHub a que se pergunta se um repositorio e publico, sem chave; os testes apontam para um de mentira. */
  githubApiUrl?: string;
  /** Onde fica a tela dos computadores (ADR 0065). Sem valor, vem do ambiente; os testes apontam para os boxes deles. */
  screen?: ScreenBoxOptions;
  /**
   * O relogio do agendamento (ADR 0036), controlado nos testes: diz o que venceu e de quando conta a nova tentativa.
   * Sem valor, o de verdade.
   */
  clock?: () => Date;
  /** Quanto o long poll das ordens ao computador espera e de quanto em quanto tempo relê o banco; os testes encurtam (ADR 0093). */
  machineOrders?: { waitMs?: number; recheckMs?: number };
  /** Quanto se espera o computador responder um pedido de pasta (ADR 0102); so o teste muda. */
  machineFoldersWaitMs?: number;
  /** A biblioteca do Ollama; os testes entregam uma de mentira. */
  ollamaLibrary?: OllamaLibraryGateway;
  /** De onde as skills instaladas vem (ADR 0097). Sem valor, o GitHub; os testes dao o deles. */
  skillRepository?: SkillRepository;
}

/** Sem a chave publica do vault, ou com uma fora do formato, a API sobe e o vault responde que nao esta pronto. */
function vaultPublicKey(value: string | undefined, logger: LogSink = new Logger("Vault")): VaultPublicKey | undefined {
  try {
    return loadVaultPublicKey(value);
  } catch (error) {
    if (!(error instanceof VaultError)) throw error;
    logger.warn(error.message);
    return undefined;
  }
}

/**
 * O composition root da API: cria banco, repositorios, gateways, services, use
 * cases, o worker da fila unica e o servidor, por constructor, na ordem
 * explicita, e devolve o runtime com startup e shutdown proprios. Nao ha
 * container, tokens, reflection nem auto-registro.
 */
export async function createApiRuntime(options: CreateApiRuntimeOptions): Promise<ApiRuntime> {
  // Toda linha de log deste processo sai sem os segredos de formato conhecido.
  maskLogPatterns(maskSecrets);
  const databasePath = options.databasePath ?? getDatabaseEnv().API_DATABASE_PATH;
  const serverEnv: ServerEnv = getServerEnv();

  // Abre o arquivo e, no modo `migrate`, aplica as migrations pendentes, com uma copia antes de mudar o schema.
  const database = options.databaseMode === "existing" ? openUpToDateAppDatabase(databasePath) : openApiDatabase(databasePath);
  let agents: AgentsStore | undefined;
  try {
    if (options.agentsDatabasePath !== undefined) agents = new AgentsStore(openUpToDateAgentsDatabase(options.agentsDatabasePath), { leaseMs: agentsLeaseMs(), cancelPollMs: agentsCancelPollMs(), defaultProject: (userId) => new SqliteProjectQuery(database).defaultProjectId(userId), warn: (message) => (options.logger ?? new Logger("AgentsStore")).warn(message) });
    // Todo alimento que nasce pendente neste `app.db` abre a execucao `food-generation` no `agents.db` depois do commit (S14b,
    // D11). Sem o `agents.db` (so os testes sobem assim; `pnpm dev` e o manifesto sempre o configuram) a abertura falha e o aviso sai no log:
    // o alimento fica pendente ate o worker, que varre os pendentes sem execucao, o alcancar.
    useFoodGenerationRuns(database, agents ? createFoodGenerationRuns(agents) : unavailableFoodGenerationRuns);
    const taskRepository = new SqliteTaskRepository(database);
    const tagRepository = new SqliteTagRepository(database);
    const placeSearch = new PhotonPlaceSearchGateway();
    const taskCardQuery = new SqliteTaskCardQuery(database);
    const projectQuery = new SqliteProjectQuery(database);
    const projectRepository = new SqliteProjectRepository(database);
    const artifactRepository = new SqliteArtifactRepository(database);
    const artifactTaskLinkQuery = new SqliteArtifactTaskLinkQuery(database);
    const recurrenceRepository = new SqliteRecurrenceRepository(database);
    const workoutCatalog = new SqliteWorkoutCatalog(database);
    const entityBatchWriter = new SqliteEntityBatchWriter(database);
    const idempotencyStore = new SqliteIdempotencyStore(database);
    // Os provedores de modelos vem do retrato que o worker publica no `agents.db` (spec #434): sem ele, so os servicos.
    const providerCatalog = agents?.providerCatalog ?? { read: async () => undefined };
    const modelPreferences = new SqliteModelPreferenceStore(database);
    const vaultKeys = new SqliteVaultKeyStore(database);
    // As APIs personalizadas (ADR 0098) entram no catalogo de quem as cadastrou, e so no dela.
    const customProviderStore = new SqliteCustomProviderStore(database);
    // E os computadores dela, com os modelos baixados neles (ADR 0107).
    const machineStore = new SqliteMachineStore(database);
    const modelSources = {
      catalog: async (userId: string) => personCatalog(await providerCatalog.read(), await customProviderStore.list(userId), await listMachines(machineStore, userId, options.clock?.() ?? new Date())),
      keys: (userId: string) => vaultKeys.list(userId),
      preferences: modelPreferences,
    };
    // O uso gratis (spec #436, ADR 0068, ADR 0071): a oferta (modelo e limite) e a linha que o worker grava no `agents.db` a cada
    // subida, lida a cada pedido; a API nao le variavel nenhuma dela. Antes da primeira gravacao, ou com a oferta desligada, nao
    // ha uso gratis.
    const offers = agents?.freeOffer;
    const freeOffer = offers ? () => offers.read() : async () => undefined;
    const reserveUsage = reserveUsageFromOffer(modelSources, freeOffer);
    // O que a pessoa ja usou do total gratis e o que resta, para a página Provedores e o seletor do chat (spec #436).
    const agentsUsage = agents?.usage;
    const freeSources: FreeOfferSources = {
      settings: freeOffer,
      used: agentsUsage ? (userId) => agentsUsage.freeUsed(userId) : undefined,
    };
    // O pedido de transcricao e a execucao `transcription` do `agents.db` (#354, ADR 0029): sem ele, as rotas respondem 503.
    const transcriptionRuns = agents ? new AgentsStoreTranscriptionRuns(agents, reserveUsage) : unavailableTranscriptionRuns;

    // O lote do agente (`apply_changes`, ADR 0053): os mesmos casos de uso de dominio que o worker usava, agora pelo HTTP. O local de uma
    // tarefa fica como foi dito (o agente consulta `search_places` antes); o video do YouTube de uma nota vira o pedido de transcricao.
    const agentWorkspace = new AgentWorkspace({
      tasks: taskRepository,
      artifacts: artifactRepository,
      taskCards: taskCardQuery,
      projects: projectQuery,
      recurrences: recurrenceRepository,
      workouts: workoutCatalog,
      batchWriter: entityBatchWriter,
      ...(agents
        ? {
            transcriptions: new SqliteTranscriptionRequestPlanner({
              runs: createTranscriptionRunsPort(agents, reserveUsage),
              taskCards: taskCardQuery,
              artifacts: artifactRepository,
              recurrences: recurrenceRepository,
            }),
          }
        : {}),
    });
    const applyAgentChanges = new ApplyAgentChangesUseCase(agentWorkspace);

    const artifactBuilder = new ArtifactBuilder(workoutCatalog);
    const materializeRecurrences = new MaterializeRecurrencesUseCase(recurrenceRepository, artifactRepository);

    const createTask = new CreateTaskUseCase(taskRepository, artifactRepository, artifactBuilder, entityBatchWriter, requestClock);
    const updateTask = new UpdateTaskUseCase(taskRepository, artifactRepository, artifactBuilder, entityBatchWriter);
    const getTask = new GetTaskUseCase(taskRepository, artifactRepository, recurrenceRepository, projectQuery);
    const deleteTask = new DeleteTaskUseCase(taskRepository);
    // A tarefa agendada vive no `agents.db` (S26); sem ele as rotas respondem 503. Quem a varre e roda e o worker.
    const scheduledTasks = agents ? new AgentsStoreScheduledTasks(agents, reserveUsage) : unavailableScheduledTaskStore;
    const scheduledProjects = new ScheduledProjects(projectQuery);
    const createScheduledTask = new CreateScheduledTaskUseCase(scheduledTasks, projectQuery, options.clock);
    const getScheduledTask = new GetScheduledTaskUseCase(scheduledTasks, scheduledProjects);
    const listScheduledTasks = new ListScheduledTasksUseCase(scheduledTasks, scheduledProjects);
    const runScheduledTask = new RunScheduledTaskUseCase(scheduledTasks);
    const activateScheduledTask = new ActivateScheduledTaskUseCase(scheduledTasks, options.clock);
    const writePermissions = new SqliteWritePermissionStore(database);
    // Sem chave: se o repositorio e publico, perguntado ao GitHub antes de liberar (ADR 0095).
    const repositoryVisibility = createGithubRepositoryVisibility({ apiUrl: options.githubApiUrl });
    const externalPermissions = new ExternalPermissionsUseCase(writePermissions);
    const updateScheduledTask = new UpdateScheduledTaskUseCase(scheduledTasks, projectQuery, options.clock);
    const listAgendaTasks = new ListAgendaTasksUseCase(taskCardQuery, materializeRecurrences);
    const listTrackedTasks = new ListTrackedTasksUseCase(taskCardQuery, materializeRecurrences);
    const listProjects = new ListProjectsUseCase(projectQuery);
    const getProjectMarkCatalog = new GetProjectMarkCatalogUseCase(new SqliteProjectMarkCatalogQuery(database));
    const suggestTags = new SuggestTagsUseCase(tagRepository);
    const searchPlaces = new SearchPlacesUseCase(placeSearch);
    const createProject = new CreateProjectUseCase(projectRepository);
    // O vault (ADR 0066): a API so cifra, com a chave publica lida uma vez. A conferencia e do worker, que le o `app.db`.
    const publicKey = vaultPublicKey(serverEnv.VAULT_PUBLIC_KEY, options.logger);
    const vault = new VaultKeysUseCase(
      new SqliteVaultKeyStore(database),
      publicKey,
      // Um computador da pessoa nao tem chave (ADR 0107).
      async (userId) => (await modelSources.catalog(userId))?.filter((provider) => !provider.machine).map((provider) => provider.id) ?? [],
    );
    // Os repositorios em que o agente trabalha sozinho (ADR 0095): a API grava e o worker le do `app.db`.
    const externalRepositories = new ExternalRepositoriesUseCase(writePermissions, repositoryVisibility);
    const defaultModel = new DefaultModelUseCase(modelSources, modelPreferences);
    // Conexoes do Composio: com a chave de cada pessoa, que so o worker abre.
    const composio = workerConnections({ requests: agents?.composioRequests, vaultKeys, publicKey });
    const guideModelProblem = async (userId: string) => modelDecisionFailure(decideModel(await readModelState(modelSources, userId)));
    const routerModel = new RouterModelUseCase(modelSources, modelPreferences);
    const customProviders = new CustomProvidersUseCase(customProviderStore);
    // A API so le a biblioteca do Ollama (ADR 0100): quem baixa e o computador da pessoa.
    const ollamaModels = new OllamaModelsUseCase(options.ollamaLibrary ?? new HttpOllamaLibraryGateway());
    const machines = new MachinesUseCase(machineStore, ollamaModels, options.clock);
    const personSkillStore = new SqlitePersonSkillStore(database, options.clock);
    const personSkills = new PersonSkillsUseCase(personSkillStore, options.skillRepository ?? new GithubSkillRepository(), new WorkerAgentFiles());
    const personAgentStore = new SqlitePersonAgentStore(database);
    const personAgents = new PersonAgentsUseCase(personAgentStore, routerModel, modelSources, claudeLocalProblem(serverEnv), personSkillStore);

    const listArtifacts = new ListArtifactsUseCase(artifactRepository, artifactTaskLinkQuery, projectQuery);
    const getArtifact = new GetArtifactUseCase(artifactRepository, artifactTaskLinkQuery, projectQuery);
    const getProject = new GetProjectUseCase(projectQuery, taskCardQuery, listArtifacts, materializeRecurrences);
    const updateProject = new UpdateProjectUseCase(projectRepository);
    const updateArtifact = new UpdateArtifactUseCase(
      artifactRepository,
      artifactTaskLinkQuery,
      artifactBuilder,
      taskRepository,
      entityBatchWriter,
    );
    const deleteArtifact = new DeleteArtifactUseCase(artifactRepository);

    const listRecurrences = new ListRecurrencesUseCase(recurrenceRepository);
    const createRecurrence = new CreateRecurrenceUseCase(recurrenceRepository, createTask, taskRepository);
    const getRecurrence = new GetRecurrenceUseCase(recurrenceRepository);
    const updateRecurrence = new UpdateRecurrenceUseCase(recurrenceRepository, createTask, taskRepository);
    const deleteRecurrence = new DeleteRecurrenceUseCase(recurrenceRepository);

    const deleteScheduledTask = new DeleteScheduledTaskUseCase(scheduledTasks);

    // A pasta de skills e agentes tem um servico e um watcher, compartilhados pelas rotas e pelo worker.
    const { files: agentFiles, bootstrap: agentFilesBootstrap } = createAgentFiles(serverEnv, artifactRepository);

    const dailyReading = createDailyReading({
      cards: taskCardQuery,
      artifacts: artifactRepository,
      artifactBuilder,
      createTask,
      batchWriter: entityBatchWriter,
      recurrences: materializeRecurrences,
    });
    const cancelTranscription = new CancelTranscriptionUseCase(dailyReading, transcriptionRuns);
    // A Leitura diaria e o servico local compartilham a porta da leitura e as
    // relacoes de tarefa montadas uma vez aqui.
    const requestTranscription = new RequestTranscriptionUseCase(dailyReading, transcriptionRuns);
    // Guardar conteudo e uma execucao `save-content` do `agents.db` (#354, D11): sem ele, as rotas respondem 503.
    const savedContentRuns = agents ? new AgentsStoreSavedContentRuns(agents) : unavailableSavedContentRuns;
    const saveDailyReading = new SaveDailyReadingUseCase(dailyReading, savedContentRuns, requestTranscription);
    const saveWhatsAppSummary = new SaveWhatsAppSummaryUseCase(dailyReading, savedContentRuns);
    const saveSleepNight = new SaveSleepNightUseCase(artifactRepository, artifactTaskLinkQuery, taskRepository, createTask, entityBatchWriter);
    const saveWorkout = new SaveWorkoutUseCase(artifactRepository, artifactTaskLinkQuery, taskRepository, entityBatchWriter, projectQuery, projectRepository);
    const createArtifact = new CreateArtifactUseCase(artifactBuilder, taskRepository, entityBatchWriter, undefined, requestTranscription, artifactRepository);
    const transcriptionWorker = new TranscriptionWorkerUseCase(dailyReading, transcriptionRuns);
    // O relato de deploy do pipeline mora no `agents.db` como execucao `deploy` (ADR 0031, #354): nada dele escreve no
    // `app.db`. A execucao que some vira interrompida e o texto dos logs antigos sai na varredura `reported-runs` do
    // contexto `agents` do apps/worker, nao aqui. Sem o `agents.db`, as rotas respondem 503.
    const deployReports = agents ? new AgentsStoreDeployRunReports(agents) : unavailableDeployRunReports;
    const reportDeployRun = new ReportDeployRunUseCase(deployReports);
    const getDeployRun = new GetDeployRunUseCase(deployReports);
    const appendDeployLog = new AppendDeployLogUseCase(deployReports);
    const readDeployLog = new ReadDeployLogUseCase(deployReports);

    // O chat local e so registrado pela API no `agents.db` (sem job, worker ou fila); o turno sem sinal de vida vira
    // interrompido pela varredura do worker (contexto `agents`, feature `reported-runs`, ADR 0032). Sem o `agents.db`, 503.
    const localChats = agents ? new AgentsStoreLocalChats(agents, projectQuery) : unavailableLocalChats;
    const reportLocalChat = new ReportLocalChatUseCase(localChats);
    // O que espera o app do computador da pessoa, pelo long poll dele: as pastas e o que o agente pede aos modelos.
    const folderRequests = new MachineFolderRequests(options.machineFoldersWaitMs);
    const machineGenerations = new MachineGenerationsUseCase(agents?.machineGenerations);
    const machineOrders = new MachineOrdersUseCase(machineStore, {
      ...options.machineOrders,
      folders: folderRequests,
      generations: machineGenerations,
    });
    // As pastas do computador passam pelo mesmo long poll das ordens (ADR 0102), sem gravar caminho nenhum.
    const machineFolders = new MachineFoldersUseCase(machineStore, folderRequests, machineOrders.waiters, projectQuery, options.clock);

    // A fronteira com o runtime dos agentes: so ela conhece o `agents.db`. Sem ele, as rotas respondem 503.
    const agentRuntime: AgentRuntimeClient = agents ? new AgentsStoreRuntimeClient(agents) : unavailableAgentRuntimeClient;
    const externalWrites = new ExternalWritesUseCase(
      new SqliteWriteRequestStore(database), writePermissions, repositoryVisibility, agents ? agentRuntime : undefined, options.clock,
    );
    const createAgentRun = new CreateAgentRunUseCase(agentRuntime, projectQuery, reserveUsage);
    const listAgentRuns = new ListAgentRunsUseCase(agentRuntime);
    const getAgentRun = new GetAgentRunUseCase(agentRuntime, projectQuery, new SqliteCreatedByRunQuery(database), taskCardQuery, artifactRepository);
    const cancelAgentRun = new CancelAgentRunUseCase(agentRuntime, cancelTranscription);
    const threads = new ThreadsService(agents ? new AgentsStoreThreads(agents) : unavailableThreadStore, (userId) => projectQuery.defaultProjectId(userId));
    const setAgentRunSituation = new SetAgentRunSituationUseCase(agentRuntime, threads);
    const agentRunUpdates = new AgentRunUpdatesUseCase(agentRuntime, options.agentRunUpdates);

    // As rotas por id de `/api/requests` leem o `agents.db`. Sem ele a fonte nao conhece id nenhum e tudo responde 404.
    const conversationRuntime = agents ? new AgentsStoreRuntimeClient(agents) : noConversationRuntimeClient;
    const requestSource = agents ? new AgentsStoreRequestSource(agents) : NO_AGENTS_SOURCE;
    const requestTargets = new RequestTargets(requestSource);
    const requestAppData = new DomainRequestAppData(projectQuery, new SqliteCreatedByRunQuery(database), taskRepository, artifactRepository);
    const agentRequests = new AgentRequests(requestSource, requestAppData, agentRuntime, requestTargets);
    // A criacao das execucoes avulsas dos pedidos (S21): edicao, fala e edicao de arquivo de skill ou agente, no `agents.db`.
    const standaloneRuns: StandaloneRunClient = agents ? new AgentsStoreRuntimeClient(agents) : noStandaloneRunClient;
    const standaloneRequests = new StartStandaloneRequests(
      standaloneRuns,
      { tasks: taskRepository, artifacts: artifactRepository },
      agentFiles,
      (userId, id) => agentRequests.view(id, { userId }),
      reserveUsage,
    );
    // A criacao do chat (S20, cutover da S22b): todo turno nasce no `agents.db`, sem ele as rotas respondem 503.
    const chatRequests = new StartChatRequests(agentRuntime, requestTargets, projectQuery, (userId, id) => agentRequests.view(id, { userId }), reserveUsage);
    const setConversationProject = new SetConversationProjectUseCase(requestTargets, conversationRuntime, projectQuery);
    const setConversationSkipReview = new SetConversationSkipReviewUseCase(requestTargets, threads, agentRequests);

    // Estaticas antes das parametrizadas: `/api/requests/model/options` nao pode cair em `:requestId`, e
    // `/api/requests/edit|model|voice` vem antes de `:requestId/cancel`.
    const screenBoxes = createScreenBoxDirectory(
      options.screen ?? { namespace: serverEnv.AGENT_BOX_NAMESPACE, localUrl: serverEnv.AGENT_LOCAL_BOX_URL },
    );
    const routes: ApiDeclaredRoute[] = [
      listTrackedTasksRoute(listTrackedTasks),
      listAgendaTasksRoute(listAgendaTasks),
      createTaskRoute(createTask),
      applyAgentChangesRoute(applyAgentChanges),
      // Estaticas antes de `/api/tasks/:taskId`.
      saveDailyReadingRoute(saveDailyReading),
      saveWhatsAppSummaryRoute(saveWhatsAppSummary),
      saveSleepNightRoute(saveSleepNight),
      saveWorkoutRoute(saveWorkout),
      requestTranscriptionRoute(requestTranscription),
      reserveTranscriptionRoute(transcriptionWorker),
      renewTranscriptionLeaseRoute(transcriptionWorker),
      deliverTranscriptionRoute(transcriptionWorker),
      reportDeployRunRoute(reportDeployRun),
      // Mais especificas que `/api/tasks/:taskId`: o detalhe de deploy pelo caminho antigo (o id da execucao); sai com as ultimas telas que o leem (S29b, S31b).
      appendDeployLogRoute(appendDeployLog),
      getDeployRunRoute(getDeployRun),
      readDeployLogRoute(readDeployLog),
      getTaskRoute(getTask),
      updateTaskRoute(updateTask),
      deleteTaskRoute(deleteTask),
      listProjectsRoute(listProjects),
      createProjectRoute(createProject),
      // Estatica antes de `/api/projects/:projectId`.
      getProjectMarkCatalogRoute(getProjectMarkCatalog),
      getProjectRoute(getProject),
      updateProjectRoute(updateProject),
      suggestTagsRoute(suggestTags),
      searchPlacesRoute(searchPlaces),
      listComposioConnectionsRoute(new ListComposioConnectionsUseCase(composio)),
      // Estatica antes de `/api/ai/connections/toolkits/:slug` e `/api/ai/connections/:connectionId`.
      searchComposioToolkitsRoute(new SearchComposioToolkitsUseCase(composio)),
      getComposioToolkitDetailRoute(new GetComposioToolkitDetailUseCase(composio, agents, guideModelProblem)),
      refreshComposioToolkitGuideRoute(new RefreshComposioToolkitGuideUseCase(composio, agents, guideModelProblem)),
      startComposioConnectionRoute(new StartComposioConnectionUseCase(composio)),
      deleteComposioConnectionRoute(new DeleteComposioConnectionUseCase(composio)),
      listVaultKeysRoute(vault),
      saveVaultKeyRoute(vault),
      deleteVaultKeyRoute(vault),
      listChosenRepositoriesRoute(externalRepositories),
      chooseRepositoryRoute(externalRepositories),
      removeRepositoryRoute(externalRepositories),
      listProvidersRoute(new ProvidersUseCase(modelSources, customProviderStore, vault)),
      createCustomProviderRoute(customProviders),
      updateCustomProviderRoute(customProviders),
      removeCustomProviderRoute(customProviders),
      getDefaultModelRoute(defaultModel),
      setDefaultModelRoute(defaultModel),
      getRouterModelRoute(routerModel),
      setRouterModelRoute(routerModel),
      clearRouterModelRoute(routerModel),
      listMachinesRoute(machines),
      reportMachineRoute(machines),
      requestMachineModelRoute(machines),
      streamMachineOrdersRoute(machineOrders),
      listMachineFoldersRoute(machineFolders),
      openMachineFolderRoute(machineFolders),
      answerMachineFolderRoute(machineFolders),
      claimMachineGenerationRoute(machineGenerations),
      writeMachineGenerationRoute(machineGenerations),
      removeMachineRoute(machines),
      searchOllamaModelsRoute(ollamaModels),
      listOllamaTagsRoute(ollamaModels),
      listPersonAgentsRoute(personAgents),
      createPersonAgentRoute(personAgents),
      updatePersonAgentRoute(personAgents),
      removePersonAgentRoute(personAgents),
      listAvailableSkillsRoute(personSkills),
      installSkillRoute(personSkills),
      createSkillRoute(personSkills),
      updateSkillRoute(personSkills),
      removeSkillRoute(personSkills),
      readSkillFilesRoute(personSkills),
      readRoleFilesRoute(personSkills),
      listArtifactsRoute(listArtifacts),
      createArtifactRoute(createArtifact),
      getArtifactRoute(getArtifact),
      updateArtifactRoute(updateArtifact),
      setArtifactBookmarkRoute(new SetArtifactBookmarkUseCase(artifactRepository)),
      deleteArtifactRoute(deleteArtifact),
      listRecurrencesRoute(listRecurrences),
      createRecurrenceRoute(createRecurrence),
      getRecurrenceRoute(getRecurrence),
      updateRecurrenceRoute(updateRecurrence),
      deleteRecurrenceRoute(deleteRecurrence),
      getModelOptionsRoute((userId) => personProviders(userId, modelSources), (actor) => freeUsageOf(freeSources, actor)),
      getFreeUsageRoute((actor) => freeUsageOf(freeSources, actor)),
      getClaudeCodeCommandsRoute(),
      listChatCommandsRoute(personAgentStore, personSkillStore, vaultKeys),
      listRequestsRoute(agentRequests),
      startRequestRoute(chatRequests, modelSources.catalog, freeOffer),
      startEditRequestRoute(standaloneRequests, modelSources.catalog, freeOffer),
      startModelRequestRoute(chatRequests, modelSources.catalog, freeOffer),
      startVoiceRequestRoute(standaloneRequests),
      // A tarefa agendada (ADR 0036): sob `/api/requests` para pedir a permissao de um pedido ao assistente.
      listScheduledTasksRoute(listScheduledTasks),
      createScheduledTaskRoute(createScheduledTask),
      getScheduledTaskRoute(getScheduledTask),
      updateScheduledTaskRoute(updateScheduledTask),
      deleteScheduledTaskRoute(deleteScheduledTask),
      runScheduledTaskRoute(runScheduledTask),
      activateScheduledTaskRoute(activateScheduledTask),
      // Os pedidos de aprovacao de escrita num servico externo (ADR 0095).
      listExternalWritesRoute(externalWrites),
      approveExternalWriteRoute(externalWrites),
      rejectExternalWriteRoute(externalWrites),
      allowExternalWriteRoute(externalWrites),
      listExternalPermissionsRoute(externalPermissions),
      removeExternalPermissionRoute(externalPermissions),
      // Estatica antes de `:requestId`: o relato do chat local pela identidade da sessao do Claude Code.
      reportLocalChatRoute(reportLocalChat),
      getRequestRoute(agentRequests),
      cancelRequestRoute(agentRequests, cancelTranscription, agents ? scheduledTasks : undefined),
      setConversationProjectRoute(setConversationProject),
      setConversationSkipReviewRoute(setConversationSkipReview),
      listAgentFilesRoute(agentFiles),
      readAgentFileRoute(agentFiles),
      listAgentFileBackupsRoute(agentFiles),
      restoreAgentFileRoute(agentFiles),
      requestAgentFileEditRoute(agentFiles, standaloneRequests),
      listAgentRunsRoute(listAgentRuns),
      createAgentRunRoute(createAgentRun),
      getAgentRunRoute(getAgentRun),
      cancelAgentRunRoute(cancelAgentRun),
      setAgentRunSituationRoute(setAgentRunSituation),
      listAgentRunUpdatesRoute(agentRunUpdates),
      streamAgentRunUpdatesRoute(agentRunUpdates),
      listThreadsRoute(threads),
      getThreadRoute(threads),
      setThreadSituationRoute(threads),
      getComputerScreenRoute(new GetComputerScreenUseCase(screenBoxes)),
    ];

    assertDeclaredOperations(routes);
    const fastify = createFastifyInstance({ bodyLimit: options.bodyLimit });
    registerApiRoutes(fastify, routes, {
      authKeys: options.authKeys,
      badgeClock: options.badgeClock,
      idempotencyStore,
      logger: options.logger,
      onAdmin: (userId) => agentFilesBootstrap.adopt(userId),
      runOrigins: agents?.runs,
    });
    // Em producao a API nao se descreve (#545): o caminho passa a ser 404, como qualquer outro que nao existe.
    if (serverEnv.NODE_ENV !== "production") await registerDocumentation(fastify, routes);
    // A tela do computador (ADR 0065) e um WebSocket: fora das rotas declaradas, no servidor HTTP.
    const detachScreen = attachScreenUpgrade(fastify.server, { boxes: screenBoxes, authKeys: options.authKeys, badgeClock: options.badgeClock });
    fastify.addHook("preClose", async () => detachScreen());

    const lifecycle = createRuntimeLifecycle({
      agentFiles: agentFilesBootstrap,
      fastify,
      database: {
        close: () => {
          agents?.database.close();
          database.close();
        },
      },
    });

    return {
      agents,
      fastify,
      routes,
      agentFiles,
      agentFilesBootstrap,
      start: lifecycle.start,
      close: lifecycle.close,
    };
  } catch (error) {
    agents?.database.close();
    await database.close();
    throw error;
  }
}
