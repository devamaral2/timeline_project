import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";
import { ArtifactOwnershipError, type Artifact } from "../../domain";
import type { ArtifactTaskLinkQuery, ArtifactRepository, ProjectQuery } from "../../domain/ports";
import type { ArtifactDto, SleepData, SleepPreviousNight } from "@repo/contracts";
import { shiftDayKey } from "@repo/timeline";
import { toArtifactDto } from "../../api-core/dto/artifact.dto";
import { isSharedArtifactType, isSharedTask } from "../../api-core/shared-visibility";

/** A noite anterior que ainda vale como comparativo: no máximo 7 dias antes desta. */
const PREVIOUS_NIGHT_MAX_GAP_DAYS = 7;

const nightDateOf = (artifact: Artifact): string | undefined => (artifact.data as SleepData).date;

export class GetArtifactUseCase {
  constructor(
    private readonly artifactRepository: Pick<ArtifactRepository, "findById" | "listByUserId">,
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
    const dto = toArtifactDto(artifact, actor.shared ? links.filter(isSharedTask) : links, project);
    if (dto.type !== "sleep") return dto;
    return { ...dto, previousNight: await this.previousNightOf(artifact) };
  }

  /**
   * A noite do mesmo dono com a maior `date` anterior à desta, até 7 dias antes; calculada na leitura, nunca guardada
   * (editar uma das duas noites muda o comparativo). Noite sem `date` não tem anterior.
   */
  private async previousNightOf(artifact: Artifact): Promise<SleepPreviousNight | null> {
    const date = nightDateOf(artifact);
    if (!date || !artifact.userId) return null;
    const earliest = shiftDayKey(date, -PREVIOUS_NIGHT_MAX_GAP_DAYS);
    const candidates = (await this.artifactRepository.listByUserId(artifact.userId, { types: ["sleep"] })).flatMap((candidate) => {
      const candidateDate = nightDateOf(candidate);
      const eligible = candidate.id !== artifact.id && candidate.userId === artifact.userId && candidateDate !== undefined && candidateDate < date && candidateDate >= earliest;
      return eligible ? [{ candidate, date: candidateDate }] : [];
    });
    // Duas noites com a mesma data (a spec deixa de fora): vale a mais antiga, como na gravação do Hermes.
    candidates.sort((left, right) => right.date.localeCompare(left.date) || left.candidate.createdAt.getTime() - right.candidate.createdAt.getTime() || left.candidate.id.localeCompare(right.candidate.id));
    const best = candidates[0];
    return best ? { date: best.date, data: best.candidate.data as SleepData } : null;
  }
}
