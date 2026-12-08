import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";
import type { ArtifactType } from "../../domain";
import type { ArtifactTaskLinkQuery, ArtifactRepository, ProjectQuery } from "../../domain/ports";
import type { ArtifactDto } from "@repo/contracts";
import { hasTextBody } from "@repo/contracts/artifact-types";
import { toArtifactDto } from "../../api-core/dto/artifact.dto";
import { isSharedArtifactType, isSharedTask, withoutRoute } from "../../api-core/shared-visibility";

export interface ListArtifactsFilter {
  type?: ArtifactType;
  /** `global`: os artefatos sem dono de um tipo (alimentos e exercicios), por nome. Ausente, os do usuario. */
  scope?: "global";
  tag?: string;
  /** Busca no nome e, nos artefatos de texto, no corpo. Ja normalizada (minuscula). */
  q?: string;
  /** Somente os artefatos que aparecem neste tarefa. */
  taskId?: string;
  /** Somente os artefatos deste projeto. O global nao tem projeto e fica de fora. */
  projectId?: string;
  limit?: number;
}

export function filterArtifacts(artifacts: ArtifactDto[], filter: ListArtifactsFilter): ArtifactDto[] {
  const matching = artifacts.filter((artifact) => {
    if (filter.tag && !artifact.tags.includes(filter.tag)) return false;
    if (filter.q) {
      const body = hasTextBody(artifact) ? artifact.data.body : "";
      if (!`${artifact.name}\n${body}`.toLowerCase().includes(filter.q)) return false;
    }
    if (filter.taskId && !(artifact.tasks ?? []).some((link) => link.taskId === filter.taskId)) return false;
    if (filter.projectId && artifact.project?.id !== filter.projectId) return false;
    return true;
  });
  return filter.limit === undefined ? matching : matching.slice(0, filter.limit);
}

/** Os artefatos do usuario, do editado mais recentemente para o mais antigo, sem as copias feitas para tarefas. */
export class ListArtifactsUseCase {
  constructor(
    private readonly artifactRepository: Pick<ArtifactRepository, "listByUserId" | "listGlobal">,
    private readonly linkQuery: ArtifactTaskLinkQuery,
    private readonly projects: Pick<ProjectQuery, "byIds">,
  ) {}

  async execute(input: ListArtifactsFilter | undefined, actor: AuthenticatedUser): Promise<ArtifactDto[]> {
    const filter = input ?? {};
    if (filter.scope === "global") {
      const globals = filter.type ? await this.artifactRepository.listGlobal(filter.type) : [];
      return filterArtifacts(globals.map((artifact) => toArtifactDto(artifact, [])), filter);
    }

    const owned = await this.artifactRepository.listByUserId(
      actor.userId,
      filter.type ? { types: [filter.type] } : undefined,
    );
    const artifacts = actor.shared ? owned.filter((artifact) => isSharedArtifactType(artifact.type)) : owned;
    const links = await this.linkQuery.linksOf(artifacts.map((artifact) => artifact.id));
    const projects = await this.projects.byIds([...new Set(artifacts.flatMap((artifact) => artifact.projectId ?? []))]);
    return filterArtifacts(
      artifacts.map((artifact) => {
        const all = links.get(artifact.id) ?? [];
        const dto = toArtifactDto(artifact, actor.shared ? all.filter(isSharedTask) : all, projects.get(artifact.projectId ?? ""));
        return actor.shared ? withoutRoute(dto) : dto;
      }),
      filter,
    );
  }
}
