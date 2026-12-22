import { ConfigAdmins } from "../../api-core/agent/config/agent-config-access";
import { AgentFileArtifactsReconciler } from "../../api-core/agent/config/agent-file-artifacts.reconciler";
import { AgentFilesService } from "@repo/agent-files";
import { RouterArtifactsReconciler } from "../../api-core/agent/config/router-artifacts.reconciler";
import { getServerEnv } from "../../config/env";

/**
 * Mantem os artefatos `router` dos JEVs em dia. Com `AGENT_FILES_DIR`, carrega a pasta na subida, acompanha as
 * edicoes do agente e mantem os artefatos `skill`/`agent` em dia; sem ela, nada acontece.
 *
 * O startup e o shutdown sao explicitos: o adaptador do lifecycle do processo chama `start` e `stop`.
 */
export class AgentFilesBootstrap {
  constructor(
    private readonly files: AgentFilesService,
    private readonly reconciler: AgentFileArtifactsReconciler,
    private readonly routerArtifacts: RouterArtifactsReconciler,
    private readonly admins: ConfigAdmins = new ConfigAdmins(),
  ) {}

  /**
   * Quem administra acessou a configuracao (#461): na primeira vez, ganha os artefatos `router`, `skill` e `agent`.
   * Sem administrador conhecido nao ha dono dos artefatos, entao nada e criado na subida.
   */
  async adopt(userId: string): Promise<void> {
    if (!this.admins.adopt(userId)) return;
    await this.routerArtifacts.sync();
    await this.reconciler.sync(this.files.entries());
  }

  async start(): Promise<void> {
    await this.routerArtifacts.sync();
    if (!getServerEnv().AGENT_FILES_DIR) return;
    await this.files.start();
    await this.reconciler.start();
  }

  stop(): void {
    this.files.stop();
  }
}
