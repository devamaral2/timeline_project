import type { WorkoutSessionInput, WorkoutSessionResult } from "@repo/contracts";
import { Artifact, Task, type ArtifactModel } from "../../domain";
import type { ArtifactRepository, ArtifactTaskLinkQuery, EntityBatchWriter, ProjectQuery, ProjectRepository, TaskRepository } from "../../domain/ports";
import { ProjectNameTakenError } from "../../domain/projects/errors/project.errors";
import { TASK_TIME_ZONE } from "../../api-core/tasks/create-task.usecase";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";

/** O projeto onde os treinos nascem. Achado sem diferenciar maiusculas nem acentos; criado quando falta. */
export const WORKOUT_PROJECT_NAME = "Saúde";

const plain = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").trim().toLowerCase();

/** "Caminhada", "Corrida", "Esteira" ou "Treino livre": o nome da tarefa e o comeco do nome do artefato. */
export function workoutTaskName(input: WorkoutSessionInput): string {
  if (input.type === "treadmill") return "Esteira";
  if (input.type === "free_training") return "Treino livre";
  return input.activity === "running" ? "Corrida" : "Caminhada";
}

/** "Caminhada de 01/12": o dia em que a sessao comecou, em `America/Sao_Paulo`. */
export function workoutArtifactName(input: WorkoutSessionInput): string {
  const day = new Intl.DateTimeFormat("pt-BR", { timeZone: TASK_TIME_ZONE, day: "2-digit", month: "2-digit" }).format(new Date(input.startedAt));
  return `${workoutTaskName(input)} de ${day}`;
}

function windowOf(input: WorkoutSessionInput): { startedAt: Date; estimatedFinishAt: Date } {
  const startedAt = new Date(input.startedAt);
  const estimatedFinishAt = input.finishedAt ? new Date(input.finishedAt) : new Date(startedAt.getTime() + input.durationSeconds * 1000);
  return { startedAt, estimatedFinishAt };
}

/**
 * Guarda no Braid o treino que o Hermes leu do relogio (ADR 0035). A chave da sessao e (dono, tipo, `startedAt`): na
 * primeira vez nascem o artefato e a tarefa de referencia que o cria, no projeto Saúde, numa transacao so; salvar de
 * novo a mesma sessao troca os dados no mesmo artefato e reposiciona a mesma tarefa.
 *
 * Duas gravacoes do mesmo dono esperam uma pela outra: sem isso, cada uma acharia que a sessao ainda nao existe.
 */
export class SaveWorkoutUseCase {
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(
    private readonly artifactRepository: Pick<ArtifactRepository, "listByUserId">,
    private readonly linkQuery: ArtifactTaskLinkQuery,
    private readonly taskRepository: Pick<TaskRepository, "findByIds">,
    private readonly batchWriter: EntityBatchWriter,
    private readonly projectQuery: Pick<ProjectQuery, "list">,
    private readonly projectRepository: Pick<ProjectRepository, "create">,
  ) {}

  execute(input: WorkoutSessionInput, actor: AuthenticatedUser, writer?: ArtifactModel): Promise<WorkoutSessionResult> {
    const previous = this.queues.get(actor.userId) ?? Promise.resolve();
    const result = previous.catch(() => undefined).then(() => this.save(input, actor, writer));
    this.queues.set(actor.userId, result);
    const release = () => {
      if (this.queues.get(actor.userId) === result) this.queues.delete(actor.userId);
    };
    result.then(release, release);
    return result;
  }

  private async save(input: WorkoutSessionInput, actor: AuthenticatedUser, writer?: ArtifactModel): Promise<WorkoutSessionResult> {
    const signed = (artifact: Artifact) => (writer ? artifact.writtenBy(writer) : artifact);
    const { type, ...data } = input;
    const { startedAt, estimatedFinishAt } = windowOf(input);
    const existing = await this.sessionOf(actor.userId, input);
    const task = existing ? await this.workoutTaskOf(existing) : undefined;

    // O nome que a pessoa deu, o projeto para onde ela moveu e quem escreveu no nascimento nao mudam: so os dados e
    // o horario sao substituidos.
    const artifact = existing
      ? existing.revise({ data })
      : signed(Artifact.create({ userId: actor.userId, type, name: workoutArtifactName(input), data, projectId: await this.healthProjectId(actor.userId) }));
    const artifactWrite = existing
      ? { op: "update" as const, entity: artifact, expectedRevision: existing.revision }
      : { op: "create" as const, entity: artifact };

    if (task) {
      await this.batchWriter.commit({
        userId: actor.userId,
        artifacts: [artifactWrite],
        tasks: [{ op: "update", entity: task.revise({ startedAt, estimatedFinishAt }), expectedRevision: task.revision }],
      });
      return { taskId: task.id, artifactId: artifact.id, taskCreated: false, artifactCreated: false };
    }

    // Sessao nova, ou a pessoa apagou a tarefa: ela nasce (de novo), ligada ao artefato.
    const created = Task.create({
      userId: actor.userId,
      kind: "training",
      name: workoutTaskName(input),
      startedAt,
      estimatedFinishAt,
      // O treino ja aconteceu: nao ha o que lembrar.
      notifyOffsetsMinutes: [],
      artifactLinks: [{ artifactId: artifact.id, relation: "creates", fromRecurrence: false }],
      projectId: await this.healthProjectId(actor.userId),
    });
    await this.batchWriter.commit({ userId: actor.userId, artifacts: [artifactWrite], tasks: [{ op: "create", entity: created }] });
    return { taskId: created.id, artifactId: artifact.id, taskCreated: true, artifactCreated: !existing };
  }

  /** O artefato do mesmo tipo que comecou no mesmo instante; havendo mais de um, o mais antigo. */
  private async sessionOf(userId: string, input: WorkoutSessionInput): Promise<Artifact | undefined> {
    const instant = new Date(input.startedAt).getTime();
    const sessions = await this.artifactRepository.listByUserId(userId, { types: [input.type] });
    return sessions
      .filter((artifact) => artifact.userId === userId && new Date((artifact.data as { startedAt: string }).startedAt).getTime() === instant)
      .sort((a, b) => a.id.localeCompare(b.id))[0];
  }

  private async healthProjectId(userId: string): Promise<string> {
    const find = async () => (await this.projectQuery.list(userId)).find((project) => plain(project.name) === plain(WORKOUT_PROJECT_NAME));
    const found = await find();
    if (found) return found.id;
    try {
      return (await this.projectRepository.create(userId, WORKOUT_PROJECT_NAME)).id;
    } catch (error) {
      // Alguem criou entre a leitura e a gravacao.
      if (!(error instanceof ProjectNameTakenError)) throw error;
      const created = await find();
      if (!created) throw error;
      return created.id;
    }
  }

  /**
   * A tarefa da sessao nasce junto com o artefato. A pessoa pode dizer que outras tambem o criam, e pode trocar o tipo
   * de qualquer uma: entre as de pessoa que o criam, vale a mais antiga das que nao sao anteriores a ele. O vinculo e
   * conferido na propria tarefa lida, a mesma da revisao que a gravacao exige.
   */
  private async workoutTaskOf(artifact: Artifact): Promise<Task | undefined> {
    const links = (await this.linkQuery.linksOf([artifact.id])).get(artifact.id) ?? [];
    const ids = links.filter((link) => link.relation === "creates" && link.actor === "human").map((link) => link.taskId);
    return (await this.taskRepository.findByIds(ids))
      .filter((task) => task.createdAt >= artifact.createdAt && task.artifactLinks.some((link) => link.artifactId === artifact.id && link.relation === "creates"))
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))[0];
  }
}
