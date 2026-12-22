import type { ArtifactRepository, EntityBatchWriter } from "@repo/domain";
import { AgentFilesService } from "@repo/agent-files";
import { ConfigAdmins } from "../api-core/agent/config/agent-config-access";
import { AgentFileArtifactsReconciler } from "../api-core/agent/config/agent-file-artifacts.reconciler";
import { RouterArtifactsReconciler } from "../api-core/agent/config/router-artifacts.reconciler";
import type { ArtifactBuilder } from "../api-core/artifacts/services/artifact-builder.service";
import type { MaterializeRecurrencesUseCase } from "../api-core/recurrences/materialize-recurrences.usecase";
import type { CreateTaskUseCase } from "../api-core/tasks/create-task.usecase";
import { DailyReadingGate } from "../api-core/tasks/daily-reading.gate";
import type { ServerEnv } from "../config/env";
import { AgentFilesBootstrap } from "../infrastructure/agent-files/agent-files.bootstrap";

/**
 * As skills e agentes como arquivos (ADR 0005): um unico servico com watcher e um
 * unico bootstrap que o inicia e encerra. O composition root e o dono do lifecycle.
 */
export function createAgentFiles(
  env: ServerEnv,
  artifacts: ArtifactRepository,
): { files: AgentFilesService; bootstrap: AgentFilesBootstrap } {
  const files = new AgentFilesService(env.AGENT_FILES_DIR ?? "");
  // A configuracao editavel e de quem administra (o papel `admin`, #461): os artefatos nascem para cada administrador que a acessa.
  const admins = new ConfigAdmins();
  const artifactsReconciler = new AgentFileArtifactsReconciler(files, artifacts, () => admins.list());
  const routerReconciler = new RouterArtifactsReconciler(artifacts, () => admins.list());
  return { files, bootstrap: new AgentFilesBootstrap(files, artifactsReconciler, routerReconciler, admins) };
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
