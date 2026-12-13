import type { ArtifactRepository, EntityBatchWriter } from "@repo/domain";
import { AgentFilesService } from "@repo/agent-files";
import { AgentFileArtifactsReconciler } from "../api-core/agent/config/agent-file-artifacts.reconciler";
import { RouterArtifactsReconciler } from "../api-core/agent/config/router-artifacts.reconciler";
import type { ArtifactBuilder } from "../api-core/artifacts/services/artifact-builder.service";
import type { MaterializeRecurrencesUseCase } from "../api-core/recurrences/materialize-recurrences.usecase";
import type { CreateTaskUseCase } from "../api-core/tasks/create-task.usecase";
import { DailyReadingGate } from "../api-core/tasks/daily-reading.gate";
import type { ServerEnv } from "../config/env";
import { AgentFilesBootstrap } from "../infrastructure/agent-files/agent-files.bootstrap";

/** O modelo da configuracao editavel pertence ao dono configurado no ambiente (ADR 0004). */
const configOwner = (env: ServerEnv) => env.AGENT_CONFIG_OWNER_USER_ID;

/**
 * As skills e agentes como arquivos (ADR 0005): um unico servico com watcher e um
 * unico bootstrap que o inicia e encerra. O composition root e o dono do lifecycle.
 */
export function createAgentFiles(
  env: ServerEnv,
  artifacts: ArtifactRepository,
): { files: AgentFilesService; bootstrap: AgentFilesBootstrap } {
  const files = new AgentFilesService(env.AGENT_FILES_DIR ?? "");
  const artifactsReconciler = new AgentFileArtifactsReconciler(files, artifacts, () => configOwner(env));
  const routerReconciler = new RouterArtifactsReconciler(artifacts, () => configOwner(env));
  return { files, bootstrap: new AgentFilesBootstrap(files, artifactsReconciler, routerReconciler) };
}

/** A porta da Leitura diaria, montada uma vez para o pedido de transcricao e a formatacao. */
export function createDailyReading(deps: {
  cards: ConstructorParameters<typeof DailyReadingGate>[0];
  artifacts: ArtifactRepository;
  artifactBuilder: ArtifactBuilder;
  createTask: CreateTaskUseCase;
  batchWriter: EntityBatchWriter;
  recurrences: MaterializeRecurrencesUseCase;
}): DailyReadingGate {
  return new DailyReadingGate(
    deps.cards,
    deps.artifacts,
    deps.artifactBuilder,
    deps.createTask,
    deps.batchWriter,
    deps.recurrences,
  );
}
