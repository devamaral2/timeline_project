import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";
import { ArtifactOwnershipError, sleepNightsOf, type Artifact } from "@repo/domain";
import type { ArtifactTaskLinkQuery, ArtifactRepository, ProjectQuery } from "@repo/domain";
import type { ArtifactDto, SleepData, SleepPreviousNight } from "@repo/contracts";
import { withArtifactView } from "@repo/generative-ui/view";
import { shiftDayKey } from "@repo/timeline";
import { toArtifactDto } from "../../api-core/dto/artifact.dto";
import { isSharedArtifactType, withoutRoute } from "../../api-core/shared-visibility";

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
    if (artifact.isGlobal) return withArtifactView(toArtifactDto(artifact, []));
    if (artifact.userId !== actor.userId) throw new ArtifactOwnershipError();
    if (actor.shared && !isSharedArtifactType(artifact.type)) return null;

    const links = (await this.linkQuery.linksOf([artifact.id])).get(artifact.id) ?? [];
    const projectId = artifact.projectId ?? "";
    const project = (await this.projects.byIds([projectId])).get(projectId);
    const dto = toArtifactDto(artifact, links, project);
    if (dto.type === "sleep") return withArtifactView({ ...dto, previousNight: await this.previousNightOf(artifact) });
    // A tela sai por ultimo, do que a pessoa pode ler: montada antes, levaria o trajeto do GPS a um visitante.
    return withArtifactView(actor.shared ? withoutRoute(dto) : dto, artifact.customType);
  }

  /**
   * A noite do mesmo dono com a maior `date` anterior à desta, até 7 dias antes; calculada na leitura, nunca guardada
   * (editar uma das duas noites muda o comparativo). Noite sem `date` não tem anterior.
   */
  private async previousNightOf(artifact: Artifact): Promise<SleepPreviousNight | null> {
    const date = nightDateOf(artifact);
    if (!date || !artifact.userId) return null;
    const earliest = shiftDayKey(date, -PREVIOUS_NIGHT_MAX_GAP_DAYS);
    // Da mais antiga para a mais recente: a anterior e a ultima data dentro da janela, e, havendo duas nessa data
    // (a spec deixa de fora), vale a mais antiga, como na gravacao do agente.
    const candidates = sleepNightsOf(await this.artifactRepository.listByUserId(artifact.userId, { types: ["sleep"] }), artifact.userId)
      .filter((night) => night.artifact.id !== artifact.id && night.date < date && night.date >= earliest);
    const latest = candidates.at(-1)?.date;
    const best = candidates.find((night) => night.date === latest);
    return best ? { date: best.date, data: best.artifact.data as SleepData } : null;
  }
}
