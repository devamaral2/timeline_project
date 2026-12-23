import { type AuthenticatedUser, writerOrigin } from "../../http/request-identity/authenticated-user";
import type { ArtifactModel } from "@repo/domain";
import type { ArtifactRepository, EntityBatchWriter, TaskRepository } from "@repo/domain";
import type { CreateArtifactRequest } from "@repo/contracts";
import { planArtifactLinks, uniqueIds } from "../../api-core/artifacts/artifact-targets";
import type { ArtifactBuilder } from "../../api-core/artifacts/services/artifact-builder.service";
import { youtubeSaveOf } from "../../api-core/transcription/youtube-save";
import type { RequestTranscriptionUseCase } from "../request-transcription/request-transcription.usecase";

export class CreateArtifactUseCase {
  constructor(
    private readonly artifactBuilder: ArtifactBuilder,
    private readonly taskRepository: Pick<TaskRepository, "findByIds">,
    private readonly batchWriter: EntityBatchWriter,
    private readonly clock: () => Date = () => new Date(),
    /** Guardar um vídeo do YouTube vira o pedido de transcrição (`youtubeSaveOf`); sem ele, nasce como veio. */
    private readonly transcribe?: Pick<RequestTranscriptionUseCase, "execute">,
    private readonly artifacts?: Pick<ArtifactRepository, "findById">,
  ) {}

  /**
   * O artefato e as tarefas em que ele ja nasce aparecendo entram numa
   * transacao so: ou ele nasce aparecendo onde foi pedido, ou nao nasce.
   */
  async execute(
    input: CreateArtifactRequest,
    actor: AuthenticatedUser,
    /** A IA que escreveu o conteudo, quando e um modelo que cria. */
    writer?: ArtifactModel,
    /** A execucao do agente que cria (`created_by_run_id`), quando e uma pelo MCP. */
    createdByRunId?: string,
  ): Promise<{ artifactId: string }> {
    const { taskIds, ...artifactInput } = input;
    const video = this.transcribe ? youtubeSaveOf(artifactInput.type, (artifactInput.data as { body?: unknown } | undefined)?.body) : null;
    if (video && this.transcribe) {
      // O documento do vídeo nasce na Leitura diária, como pela extensão; as tarefas pedidas também o mostram.
      const { artifactId } = await this.transcribe.execute({ url: video.url }, actor);
      // Escolhido o projeto, o documento sai do da Leitura diaria e vai para ele.
      if (artifactInput.projectId) await this.moveToProject(artifactId, artifactInput.projectId, actor);
      const tasks = await planArtifactLinks(artifactId, [], uniqueIds(taskIds), this.taskRepository, actor.userId, "creates");
      if (tasks.length > 0) await this.batchWriter.commit({ userId: actor.userId, origin: writerOrigin(actor), tasks, artifacts: [] });
      return { artifactId };
    }
    const built = await this.artifactBuilder.fromCreateInput(artifactInput, actor.userId, this.clock());
    const written = writer ? built.writtenBy(writer) : built;
    const artifact = createdByRunId ? written.createdBy(createdByRunId) : written;
    // A tarefa em que o artefato nasce e o que o cria.
    const tasks = await planArtifactLinks(artifact.id, [], uniqueIds(taskIds), this.taskRepository, actor.userId, "creates");

    await this.batchWriter.commit({ userId: actor.userId, origin: writerOrigin(actor), tasks: tasks, artifacts: [{ op: "create", entity: artifact }] });
    return { artifactId: artifact.id };
  }

  private async moveToProject(artifactId: string, projectId: string, actor: AuthenticatedUser): Promise<void> {
    const stored = await this.artifacts?.findById(artifactId);
    if (!stored || stored.projectId === projectId) return;
    await this.batchWriter.commit({
      userId: actor.userId,
      origin: writerOrigin(actor),
      tasks: [],
      artifacts: [{ op: "update", entity: stored.revise({ projectId }), expectedRevision: stored.revision }],
    });
  }
}
