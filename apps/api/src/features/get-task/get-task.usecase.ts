import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";
import { TaskOwnershipError } from "@repo/domain";
import type {
  ArtifactRepository,
  ProjectQuery,
  TaskRepository,
  RecurrenceRepository,
} from "@repo/domain";
import type { ArtifactDto, TaskDto } from "@repo/contracts";
import { withArtifactView } from "@repo/generative-ui/view";
import { toTaskDto } from "../../api-core/dto/task.dto";
import { isSharedArtifactType, withoutRoute } from "../../api-core/shared-visibility";

export class GetTaskUseCase {
  constructor(
    private readonly taskRepository: Pick<TaskRepository, "findById">,
    private readonly artifactRepository: Pick<ArtifactRepository, "findByIds">,
    private readonly recurrenceRepository: Pick<RecurrenceRepository, "findById">,
    private readonly projects: Pick<ProjectQuery, "ofTasks">,
  ) {}

  async execute(input: { taskId: string }, actor: AuthenticatedUser): Promise<TaskDto | null> {
    const task = await this.taskRepository.findById(input.taskId);
    if (!task) return null;
    if (task.userId !== actor.userId) throw new TaskOwnershipError();

    const [artifacts, recurrence, projects] = await Promise.all([
      this.artifactRepository.findByIds(task.artifactLinks.map((link) => link.artifactId)),
      task.occurrence ? this.recurrenceRepository.findById(task.occurrence.recurrenceId) : null,
      this.projects.ofTasks([task.id]),
    ]);
    const project = projects.get(task.id);
    if (!project) throw new Error(`Task ${task.id} has no project`);
    const visible = actor.shared ? artifacts.filter((artifact) => isSharedArtifactType(artifact.type)) : artifacts;
    const dto = toTaskDto(task, project, visible, recurrence ?? undefined);
    // A tela sai por ultimo, do que a pessoa pode ler: montada antes, levaria o trajeto do GPS a um visitante.
    const types = new Map(visible.map((artifact) => [artifact.id, artifact.customType]));
    const readable = (artifact: ArtifactDto) => withArtifactView(actor.shared ? withoutRoute(artifact) : artifact, types.get(artifact.id));
    return { ...dto, artifacts: dto.artifacts.map((link) => ({ ...link, artifact: readable(link.artifact) })) };
  }
}
