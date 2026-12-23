import type { SleepData, SleepNightInput, SleepNightResult } from "@repo/contracts";
import { shiftDayKey, zonedTimeAt } from "@repo/timeline";
import { sleepNightsOf, Task, type Artifact, type ArtifactModel } from "@repo/domain";
import type { ArtifactRepository, ArtifactTaskLinkQuery, EntityBatchWriter, TaskRepository } from "@repo/domain";
import { TASK_TIME_ZONE, toEntityBatch, type CreateTaskUseCase } from "../../api-core/tasks/create-task.usecase";
import { type AuthenticatedUser, writerOrigin } from "../../http/request-identity/authenticated-user";

/** O nome da tarefa de referência que mostra a noite na agenda. */
const SLEEP_TASK_NAME = "Dormir";
/** A hora em que a pessoa acordou quando o relógio não disse. */
const DEFAULT_WAKE_TIME = "07:00";

/** "Noite de 02/12": o dia em que a pessoa acordou, como o resto do app escreve uma data curta. */
export function sleepNightName(date: string): string {
  const [, month, day] = date.split("-");
  return `Noite de ${day}/${month}`;
}

/** Os dados da noite como o artefato os guarda: só o que veio, sem chave vazia. */
function sleepDataOf(input: SleepNightInput): SleepData {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)) as unknown as SleepData;
}

/**
 * A janela da tarefa "Dormir", em `America/Sao_Paulo`. Com os dois horários, vai do que a pessoa deitou ao que
 * acordou; deitou "depois" de acordar no relógio (`23:10` e `05:01`), então deitou na véspera. Sem os dois, termina
 * no horário em que acordou (ou às 07:00 do dia) e começa a duração do sono antes.
 */
function sleepWindowOf(input: SleepNightInput): { startedAt: Date; estimatedFinishAt: Date } {
  if (input.bedtime !== undefined && input.wakeTime !== undefined) {
    const bedDay = input.bedtime > input.wakeTime ? shiftDayKey(input.date, -1) : input.date;
    return {
      startedAt: zonedTimeAt(bedDay, input.bedtime, TASK_TIME_ZONE),
      estimatedFinishAt: zonedTimeAt(input.date, input.wakeTime, TASK_TIME_ZONE),
    };
  }
  const estimatedFinishAt = zonedTimeAt(input.date, input.wakeTime ?? DEFAULT_WAKE_TIME, TASK_TIME_ZONE);
  return { startedAt: new Date(estimatedFinishAt.getTime() - input.trackedSleepTime * 60_000), estimatedFinishAt };
}

/**
 * Guarda no Braid a noite que o agente leu do relógio. A chave da noite é (dono, `date`) entre os artefatos de Sono:
 * na primeira vez nascem o artefato "Noite de DD/MM" e a tarefa de referência "Dormir", que o cria, numa transação só;
 * salvar de novo a mesma data troca os dados da noite no mesmo artefato e reposiciona a mesma tarefa.
 *
 * Quem chama é o agente, pelo MCP, por iniciativa dele. Duas gravações ao mesmo tempo esperam uma pela outra: sem isso,
 * cada uma acharia que a noite ainda não existe.
 */
export class SaveSleepNightUseCase {
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(
    private readonly artifactRepository: Pick<ArtifactRepository, "listByUserId">,
    private readonly linkQuery: ArtifactTaskLinkQuery,
    private readonly taskRepository: Pick<TaskRepository, "findByIds">,
    private readonly createTask: Pick<CreateTaskUseCase, "prepare">,
    private readonly batchWriter: EntityBatchWriter,
  ) {}

  execute(input: SleepNightInput, actor: AuthenticatedUser, writer?: ArtifactModel, createdByRunId?: string): Promise<SleepNightResult> {
    const previous = this.queues.get(actor.userId) ?? Promise.resolve();
    const result = previous.catch(() => undefined).then(() => this.save(input, actor, writer, createdByRunId));
    this.queues.set(actor.userId, result);
    const release = () => {
      if (this.queues.get(actor.userId) === result) this.queues.delete(actor.userId);
    };
    result.then(release, release);
    return result;
  }

  private async save(input: SleepNightInput, actor: AuthenticatedUser, writer: ArtifactModel | undefined, createdByRunId: string | undefined): Promise<SleepNightResult> {
    const signed = (artifact: Artifact) => (writer ? artifact.writtenBy(writer) : artifact);
    const data = sleepDataOf(input);
    const { startedAt, estimatedFinishAt } = sleepWindowOf(input);

    const existing = await this.nightOf(actor.userId, input.date);
    if (!existing) {
      const prepared = await this.createTask.prepare(
        {
          kind: "sleep",
          name: SLEEP_TASK_NAME,
          startedAt: startedAt.toISOString(),
          estimatedFinishAt: estimatedFinishAt.toISOString(),
          // A noite já passou: não há o que lembrar.
          notifyOffsetsMinutes: [],
          artifacts: [{ type: "sleep", name: sleepNightName(input.date), data }],
        },
        actor,
        undefined,
        createdByRunId ? { createdByRunId } : {},
      );
      const [artifact] = prepared.artifacts;
      if (!artifact) throw new Error("The sleep task was prepared without its artifact");
      await this.batchWriter.commit(toEntityBatch({ ...prepared, artifacts: [signed(artifact)] }));
      return { taskId: prepared.task.id, artifactId: artifact.id, taskCreated: true, artifactCreated: true };
    }

    // O nome que a pessoa deu ao artefato não muda: só os dados da noite são substituídos.
    const revised = signed(existing.revise({ data }));
    const task = await this.sleepTaskOf(existing.id);
    if (task) {
      await this.batchWriter.commit({
        userId: actor.userId,
        origin: writerOrigin(actor),
        artifacts: [{ op: "update", entity: revised, expectedRevision: existing.revision }],
        tasks: [{ op: "update", entity: task.revise({ startedAt, estimatedFinishAt }), expectedRevision: task.revision }],
      });
      return { taskId: task.id, artifactId: existing.id, taskCreated: false, artifactCreated: false };
    }

    // A pessoa apagou a tarefa "Dormir": ela volta, ligada ao mesmo artefato.
    const recreated = Task.create({
      userId: actor.userId,
      kind: "sleep",
      name: SLEEP_TASK_NAME,
      startedAt,
      estimatedFinishAt,
      notifyOffsetsMinutes: [],
      artifactLinks: [{ artifactId: existing.id, relation: "creates", fromRecurrence: false }],
      ...(createdByRunId ? { createdByRunId } : {}),
    });
    await this.batchWriter.commit({
      userId: actor.userId,
      origin: writerOrigin(actor),
      artifacts: [{ op: "update", entity: revised, expectedRevision: existing.revision }],
      tasks: [{ op: "create", entity: recreated }],
    });
    return { taskId: recreated.id, artifactId: existing.id, taskCreated: true, artifactCreated: false };
  }

  /** O artefato de Sono do dono com esta data; havendo mais de um, o mais antigo. */
  private async nightOf(userId: string, date: string): Promise<Artifact | undefined> {
    const sleeps = await this.artifactRepository.listByUserId(userId, { types: ["sleep"] });
    return sleepNightsOf(sleeps, userId).find((night) => night.date === date)?.artifact;
  }

  /** A tarefa de pessoa, de tipo sono, que criou o artefato e ainda existe. */
  private async sleepTaskOf(artifactId: string): Promise<Task | undefined> {
    const links = (await this.linkQuery.linksOf([artifactId])).get(artifactId) ?? [];
    const linked = links.find((link) => link.relation === "creates" && link.kind === "sleep");
    if (!linked) return undefined;
    return (await this.taskRepository.findByIds([linked.taskId]))[0];
  }
}
