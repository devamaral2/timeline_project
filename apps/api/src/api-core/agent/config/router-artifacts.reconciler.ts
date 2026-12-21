import { Logger } from "@repo/runtime";
import { routerArtifacts, type RouterArtifactSpec } from "@repo/routing";
import { Artifact } from "@repo/domain";
import type { ArtifactRepository } from "@repo/domain";

/**
 * Mantem os artefatos `router` de cada administrador (#461) em dia com a configuracao da roteadora de entrada (`@repo/routing`, a mesma que o
 * worker usa): cria os que faltam e reescreve o texto quando a configuracao mudou. O texto e do servidor, entao os
 * artefatos sao somente leitura. O artefato que a pessoa tem com um nome anterior e atualizado no lugar (mesmo id); nenhum
 * e apagado.
 */
export class RouterArtifactsReconciler {
  private readonly logger = new Logger(RouterArtifactsReconciler.name);

  constructor(
    private readonly artifacts: Pick<ArtifactRepository, "save" | "update" | "listByUserId">,
    private readonly admins: () => readonly string[],
    private readonly specs: () => RouterArtifactSpec[] = routerArtifacts,
  ) {}

  async sync(): Promise<void> {
    for (const admin of this.admins()) await this.syncFor(admin);
  }

  private async syncFor(owner: string): Promise<void> {
    try {
      const existing = new Map((await this.artifacts.listByUserId(owner, { types: ["router"] })).map((artifact) => [artifact.name, artifact]));
      for (const spec of this.specs()) {
        const renamed = existing.has(spec.name) ? undefined : spec.previousNames?.map((name) => existing.get(name)).find(Boolean);
        const current = existing.get(spec.name) ?? renamed;
        if (!current) {
          await this.artifacts.save(Artifact.create({ userId: owner, type: "router", name: spec.name, data: { body: spec.body }, tags: ["router", ...spec.tags] }));
          continue;
        }
        const tags = ["router", ...spec.tags];
        const missingTags = tags.filter((tag) => !current.tags.includes(tag));
        if (!renamed && (current.data as { body: string }).body === spec.body && missingTags.length === 0) continue;
        // Na troca de nome as etiquetas sao as novas: as antigas falavam da roteadora anterior.
        const revised = current.revise({ name: spec.name, data: { body: spec.body }, tags: renamed ? tags : [...current.tags, ...missingTags] });
        await this.artifacts.update(revised, owner, current.revision);
      }
    } catch (error) {
      this.logger.error("falha ao sincronizar os artefatos da roteadora", error instanceof Error ? error.stack : String(error));
    }
  }
}
