import { documentedOperations } from "../common/openapi-operations";
import { cancelRequestOperation } from "../features/cancel-request/cancel-request.route";
import { setConversationSkipReviewOperation } from "../features/set-conversation-skip-review/set-conversation-skip-review.route";
import { setConversationProjectOperation } from "../features/set-conversation-project/set-conversation-project.route";
import { createArtifactOperation } from "../features/create-artifact/create-artifact.route";
import { createProjectOperation } from "../features/create-project/create-project.route";
import { getProjectOperation } from "../features/get-project/get-project.route";
import { getProjectMarkCatalogOperation } from "../features/get-project-mark-catalog/get-project-mark-catalog.route";
import { updateProjectOperation } from "../features/update-project/update-project.route";
import { createRecurrenceOperation } from "../features/create-recurrence/create-recurrence.route";
import { createTaskOperation } from "../features/create-task/create-task.route";
import { applyAgentChangesOperation } from "../features/apply-agent-changes/apply-agent-changes.route";
import { deliverTranscriptionOperation } from "../features/deliver-transcription/deliver-transcription.route";
import { appendDeployLogOperation } from "../features/append-deploy-log/append-deploy-log.route";
import { readDeployLogOperation } from "../features/read-deploy-log/read-deploy-log.route";
import { getDeployRunOperation } from "../features/get-deploy-run/get-deploy-run.route";
import { reportLocalChatOperation } from "../features/report-local-chat/report-local-chat.route";
import { reportDeployRunOperation } from "../features/report-deploy-run/report-deploy-run.route";
import { deleteArtifactOperation } from "../features/delete-artifact/delete-artifact.route";
import { deleteRecurrenceOperation } from "../features/delete-recurrence/delete-recurrence.route";
import { deleteTaskOperation } from "../features/delete-task/delete-task.route";
import { getArtifactOperation } from "../features/get-artifact/get-artifact.route";
import { getModelOptionsOperation } from "../features/get-model-options/get-model-options.route";
import { getComputerScreenOperation } from "../features/get-computer-screen/get-computer-screen.route";
import { getClaudeCodeCommandsOperation } from "../features/get-claude-code-commands/get-claude-code-commands.route";
import { listChatCommandsOperation } from "../features/list-chat-commands/list-chat-commands.route";
import { getRecurrenceOperation } from "../features/get-recurrence/get-recurrence.route";
import { getRequestOperation } from "../features/get-request/get-request.route";
import { getTaskOperation } from "../features/get-task/get-task.route";
import { listAgendaTasksOperation } from "../features/list-agenda-tasks/list-agenda-tasks.route";
import { listAgentFileBackupsOperation } from "../features/list-agent-file-backups/list-agent-file-backups.route";
import { listAgentFilesOperation } from "../features/list-agent-files/list-agent-files.route";
import { listArtifactsOperation } from "../features/list-artifacts/list-artifacts.route";
import { listProjectsOperation } from "../features/list-projects/list-projects.route";
import { listRecurrencesOperation } from "../features/list-recurrences/list-recurrences.route";
import { listRequestsOperation } from "../features/list-requests/list-requests.route";
import { listScheduledTasksOperation } from "../features/list-scheduled-tasks/list-scheduled-tasks.route";
import { createScheduledTaskOperation } from "../features/create-scheduled-task/create-scheduled-task.route";
import { deleteScheduledTaskOperation } from "../features/delete-scheduled-task/delete-scheduled-task.route";
import { getScheduledTaskOperation } from "../features/get-scheduled-task/get-scheduled-task.route";
import { runScheduledTaskOperation } from "../features/run-scheduled-task/run-scheduled-task.route";
import { activateScheduledTaskOperation } from "../features/activate-scheduled-task/activate-scheduled-task.route";
import { allowExternalWriteOperation, approveExternalWriteOperation, listExternalWritesOperation, rejectExternalWriteOperation } from "../features/external-writes/external-writes.route";
import { listExternalPermissionsOperation, removeExternalPermissionOperation } from "../features/external-permissions/external-permissions.route";
import { updateScheduledTaskOperation } from "../features/update-scheduled-task/update-scheduled-task.route";
import { listTrackedTasksOperation } from "../features/list-tracked-tasks/list-tracked-tasks.route";
import { readAgentFileOperation } from "../features/read-agent-file/read-agent-file.route";
import { renewTranscriptionLeaseOperation } from "../features/renew-transcription-lease/renew-transcription-lease.route";
import { requestAgentFileEditOperation } from "../features/request-agent-file-edit/request-agent-file-edit.route";
import { requestTranscriptionOperation } from "../features/request-transcription/request-transcription.route";
import { reserveTranscriptionOperation } from "../features/reserve-transcription/reserve-transcription.route";
import { restoreAgentFileOperation } from "../features/restore-agent-file/restore-agent-file.route";
import { saveDailyReadingOperation } from "../features/save-daily-reading/save-daily-reading.route";
import { saveSleepNightOperation } from "../features/save-sleep-night/save-sleep-night.route";
import { saveWorkoutOperation } from "../features/save-workout/save-workout.route";
import { saveWhatsAppSummaryOperation } from "../features/save-whatsapp-summary/save-whatsapp-summary.route";
import { searchPlacesOperation } from "../features/search-places/search-places.route";
import {
  deleteComposioConnectionOperation,
  getComposioToolkitDetailOperation,
  listComposioConnectionsOperation,
  refreshComposioToolkitGuideOperation,
  searchComposioToolkitsOperation,
  startComposioConnectionOperation,
} from "../features/composio-connections/composio-connections.route";
import {
  deleteVaultKeyOperation,
  listVaultKeysOperation,
  saveVaultKeyOperation,
} from "../features/vault-keys/vault-keys.route";
import {
  chooseRepositoryOperation,
  listChosenRepositoriesOperation,
  removeRepositoryOperation,
} from "../features/external-repositories/external-repositories.route";
import { getDefaultModelOperation, setDefaultModelOperation } from "../features/default-model/default-model.route";
import { getFreeUsageOperation } from "../features/free-usage/free-usage.route";
import {
  answerMachineFolderOperation, claimMachineGenerationOperation, listMachineFoldersOperation, listMachinesOperation, openMachineFolderOperation, removeMachineOperation, reportMachineOperation, requestMachineModelOperation,
  streamMachineOrdersOperation, writeMachineGenerationOperation,
} from "../features/machines/machines.route";
import { listOllamaTagsOperation, searchOllamaModelsOperation } from "../features/ollama-models/ollama-models.route";
import { createPersonAgentOperation, listPersonAgentsOperation, removePersonAgentOperation, updatePersonAgentOperation } from "../features/person-agents/person-agents.route";
import {
  createSkillOperation, installSkillOperation, listAvailableSkillsOperation, readRoleFilesOperation, readSkillFilesOperation, removeSkillOperation, updateSkillOperation,
} from "../features/person-skills/person-skills.route";
import { clearRouterModelOperation, getRouterModelOperation, setRouterModelOperation } from "../features/router-model/router-model.route";
import { listProvidersOperation } from "../features/providers/providers.route";
import { createCustomProviderOperation, removeCustomProviderOperation, updateCustomProviderOperation } from "../features/custom-providers/custom-providers.route";
import { startEditRequestOperation } from "../features/start-edit-request/start-edit-request.route";
import { startModelRequestOperation } from "../features/start-model-request/start-model-request.route";
import { startRequestOperation } from "../features/start-request/start-request.route";
import { startVoiceRequestOperation } from "../features/start-voice-request/start-voice-request.route";
import { suggestTagsOperation } from "../features/suggest-tags/suggest-tags.route";
import { setArtifactBookmarkOperation } from "../features/set-artifact-bookmark/set-artifact-bookmark.route";
import { updateArtifactOperation } from "../features/update-artifact/update-artifact.route";
import { updateRecurrenceOperation } from "../features/update-recurrence/update-recurrence.route";
import { updateTaskOperation } from "../features/update-task/update-task.route";
import { cancelAgentRunOperation } from "../features/cancel-agent-run/cancel-agent-run.route";
import { createAgentRunOperation } from "../features/create-agent-run/create-agent-run.route";
import { getAgentRunOperation } from "../features/get-agent-run/get-agent-run.route";
import { listAgentRunUpdatesOperation } from "../features/list-agent-run-updates/list-agent-run-updates.route";
import { listAgentRunsOperation } from "../features/list-agent-runs/list-agent-runs.route";
import { setAgentRunSituationOperation } from "../features/set-agent-run-situation/set-agent-run-situation.route";
import { getThreadOperation } from "../features/get-thread/get-thread.route";
import { listThreadsOperation } from "../features/list-threads/list-threads.route";
import { setThreadSituationOperation } from "../features/set-thread-situation/set-thread-situation.route";
import { streamAgentRunUpdatesOperation } from "../features/stream-agent-run-updates/stream-agent-run-updates.route";
import type { ApiRouteOperation } from "../http/api-route";

/**
 * As operacoes que ja respondem pelo Fastify, na ordem em que sao registradas.
 * As estaticas vem antes das parametrizadas. O catalogo OpenAPI e os testes de
 * arquitetura usam esta lista para nao depender de reflection dos controllers.
 */
export const DECLARED_API_OPERATIONS: readonly ApiRouteOperation[] = [
  listTrackedTasksOperation,
  listAgendaTasksOperation,
  createTaskOperation,
  applyAgentChangesOperation,
  // A Leitura diaria e o pedido de transcricao sao estaticas: vem antes de `/api/tasks/:taskId`.
  saveDailyReadingOperation,
  saveWhatsAppSummaryOperation,
  saveSleepNightOperation,
  saveWorkoutOperation,
  requestTranscriptionOperation,
  reserveTranscriptionOperation,
  renewTranscriptionLeaseOperation,
  deliverTranscriptionOperation,
  reportDeployRunOperation,
  appendDeployLogOperation,
  getDeployRunOperation,
  readDeployLogOperation,
  getTaskOperation,
  updateTaskOperation,
  deleteTaskOperation,
  listProjectsOperation,
  createProjectOperation,
  getProjectMarkCatalogOperation,
  getProjectOperation,
  updateProjectOperation,
  suggestTagsOperation,
  searchPlacesOperation,
  listComposioConnectionsOperation,
  searchComposioToolkitsOperation,
  getComposioToolkitDetailOperation,
  refreshComposioToolkitGuideOperation,
  startComposioConnectionOperation,
  deleteComposioConnectionOperation,
  listVaultKeysOperation,
  saveVaultKeyOperation,
  deleteVaultKeyOperation,
  listChosenRepositoriesOperation,
  chooseRepositoryOperation,
  removeRepositoryOperation,
  listProvidersOperation,
  createCustomProviderOperation,
  updateCustomProviderOperation,
  removeCustomProviderOperation,
  getDefaultModelOperation,
  setDefaultModelOperation,
  getRouterModelOperation,
  setRouterModelOperation,
  clearRouterModelOperation,
  listMachinesOperation,
  reportMachineOperation,
  requestMachineModelOperation,
  streamMachineOrdersOperation,
  listMachineFoldersOperation,
  openMachineFolderOperation,
  answerMachineFolderOperation,
  claimMachineGenerationOperation,
  writeMachineGenerationOperation,
  removeMachineOperation,
  searchOllamaModelsOperation,
  listOllamaTagsOperation,
  listPersonAgentsOperation,
  createPersonAgentOperation,
  updatePersonAgentOperation,
  removePersonAgentOperation,
  listAvailableSkillsOperation,
  installSkillOperation,
  createSkillOperation,
  updateSkillOperation,
  removeSkillOperation,
  readSkillFilesOperation,
  readRoleFilesOperation,
  listArtifactsOperation,
  createArtifactOperation,
  getArtifactOperation,
  updateArtifactOperation,
  setArtifactBookmarkOperation,
  deleteArtifactOperation,
  listRecurrencesOperation,
  createRecurrenceOperation,
  getRecurrenceOperation,
  updateRecurrenceOperation,
  deleteRecurrenceOperation,
  getModelOptionsOperation,
  getFreeUsageOperation,
  getClaudeCodeCommandsOperation,
  listChatCommandsOperation,
  listRequestsOperation,
  startRequestOperation,
  startEditRequestOperation,
  startModelRequestOperation,
  startVoiceRequestOperation,
  listScheduledTasksOperation,
  createScheduledTaskOperation,
  getScheduledTaskOperation,
  updateScheduledTaskOperation,
  deleteScheduledTaskOperation,
  runScheduledTaskOperation,
  activateScheduledTaskOperation,
  listExternalWritesOperation,
  approveExternalWriteOperation,
  rejectExternalWriteOperation,
  allowExternalWriteOperation,
  listExternalPermissionsOperation,
  removeExternalPermissionOperation,
  reportLocalChatOperation,
  getRequestOperation,
  cancelRequestOperation,
  setConversationProjectOperation,
  setConversationSkipReviewOperation,
  listAgentFilesOperation,
  readAgentFileOperation,
  listAgentFileBackupsOperation,
  restoreAgentFileOperation,
  requestAgentFileEditOperation,
  listAgentRunsOperation,
  createAgentRunOperation,
  getAgentRunOperation,
  cancelAgentRunOperation,
  setAgentRunSituationOperation,
  listAgentRunUpdatesOperation,
  streamAgentRunUpdatesOperation,
  listThreadsOperation,
  getThreadOperation,
  setThreadSituationOperation,
  getComputerScreenOperation,
];

/**
 * O composition root chama isto antes de servir: as rotas que ele monta precisam
 * ser exatamente as desta lista, na mesma ordem, e o catalogo nao pode descrever
 * nem esquecer nenhuma delas. Uma divergencia derruba o processo no startup, em
 * vez de sumir uma rota do documento ou registrar uma rota sem documentacao.
 */
export function assertDeclaredOperations(registered: readonly Pick<ApiRouteOperation, "method" | "path">[]): void {
  const declared = DECLARED_API_OPERATIONS.map(declaredOperationKey);
  const actual = registered.map(declaredOperationKey);
  if (declared.join("|") !== actual.join("|")) {
    throw new Error(`As rotas registradas divergem das declaradas:\ndeclaradas: ${declared.join(", ")}\nregistradas: ${actual.join(", ")}`);
  }
  const documented = Object.keys(documentedOperations).sort();
  if (documented.join("|") !== [...declared].sort().join("|")) {
    throw new Error(`O catalogo OpenAPI divergiu das rotas declaradas:\ndocumentadas: ${documented.join(", ")}\ndeclaradas: ${declared.join(", ")}`);
  }
}

/** O caminho na forma do documento OpenAPI (`/api/tasks/:taskId` -> `/api/tasks/{taskId}`). */
export function openApiPath(path: string): string {
  return path.replace(/:(\w+)/g, "{$1}");
}

/** A chave da operacao no catalogo (`METODO /caminho`). */
export function declaredOperationKey(operation: Pick<ApiRouteOperation, "method" | "path">): string {
  return `${operation.method} ${openApiPath(operation.path)}`;
}
