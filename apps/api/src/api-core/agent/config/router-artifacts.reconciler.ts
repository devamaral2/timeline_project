import { Logger } from "@repo/runtime";
import { routerArtifacts, type RouterArtifactSpec } from "@repo/routing";
import { Artifact } from "@repo/domain";
import type { ArtifactRepository } from "@repo/domain";

/**
 * Mantem os artefatos `router` do dono em dia com a configuracao da roteadora de entrada (`@repo/routing`, a mesma que o
 * worker usa): cria os que faltam e reescreve o texto quando a configuracao mudou. O texto e do servidor, entao os
 * artefatos sao somente leitura.
 */
export class RouterArtifactsReconciler {
  private readonly logger = new Logger(RouterArtifactsReconciler.name);

  constructor(
    private readonly artifacts: Pick<ArtifactRepository, "save" | "update" | "listByUserId">,
    private readonly ownerUserId: () => string | undefined,
    private readonly specs: () => RouterArtifactSpec[] = routerArtifacts,
  ) {}

  async sync(): Promise<void> {
    const owner = this.ownerUserId();
    if (!owner) return;
    try {
      const existing = new Map((await this.artifacts.listByUserId(owner, { types: ["router"] })).map((artifact) => [artifact.name, artifact]));
      for (const spec of this.specs()) {
        const current = existing.get(spec.name);
        if (!current) {
          await this.artifacts.save(Artifact.create({ userId: owner, type: "router", name: spec.name, data: { body: spec.body }, tags: ["router", ...spec.tags] }));
          continue;
        }
        const tags = ["router", ...spec.tags];
        const missingTags = tags.filter((tag) => !current.tags.includes(tag));
        if ((current.data as { body: string }).body === spec.body && missingTags.length === 0) continue;
        await this.artifacts.update(current.revise({ data: { body: spec.body }, tags: [...current.tags, ...missingTags] }), owner, current.revision);
      }
    } catch (error) {
      this.logger.error("falha ao sincronizar os artefatos da roteadora", error instanceof Error ? error.stack : String(error));
    }
  }
}
