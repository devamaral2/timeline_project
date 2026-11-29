import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";
import { ArtifactOwnershipError } from "../../domain";
import type { ArtifactTaskLinkQuery, ArtifactRepository, ProjectQuery } from "../../domain/ports";
import type { ArtifactDto } from "@repo/contracts";
import { toArtifactDto } from "../../api-core/dto/artifact.dto";
import { isSharedArtifactType, isSharedTask } from "../../api-core/shared-visibility";

export class GetArtifactUseCase {
  constructor(
    private readonly artifactRepository: Pick<ArtifactRepository, "findById">,
    private readonly linkQuery: ArtifactTaskLinkQuery,
    private readonly projects: Pick<ProjectQuery, "byIds">,
  ) {}

  /** Um artefato global e de todos: qualquer usuario le, sem as tarefas dos outros. */
  async execute(input: { artifactId: string }, actor: AuthenticatedUser): Promise<ArtifactDto | null> {
    const artifact = await this.artifactRepository.findById(input.artifactId);
    if (!artifact) return null;
    if (artifact.isGlobal) return toArtifactDto(artifact, []);
    if (artifact.userId !== actor.userId) throw new ArtifactOwnershipError();
    if (actor.shared && !isSharedArtifactType(artifact.type)) return null;

    const links = (await this.linkQuery.linksOf([artifact.id])).get(artifact.id) ?? [];
    const projectId = artifact.projectId ?? "";
    const project = (await this.projects.byIds([projectId])).get(projectId);
    return toArtifactDto(artifact, actor.shared ? links.filter(isSharedTask) : links, project);
  }
}
