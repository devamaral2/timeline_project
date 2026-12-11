import type { DailyReadingResult } from "@repo/contracts";
import { dayKeyOf, zonedDayEnd, zonedDayStart, zonedTimeAt } from "@repo/timeline";
import type { Artifact, ArtifactModel, Task } from "../../domain";
import type { ArtifactRepository, EntityBatchWriter, TaskCardQuery } from "../../domain/ports";
import type { ArtifactBuilder } from "../artifacts/services/artifact-builder.service";
import { TASK_TIME_ZONE, toEntityBatch, type CreateTaskUseCase } from "../tasks/create-task.usecase";
import { EMAIL_SUMMARY_TASK_NAME, emailSummaryTitle } from "./email-summary-names";

/** A hora do dia em que a tarefa do resumo comeca e termina: as do prompt do e-mail do dia. */
const START_TIME = "08:00";
const FINISH_TIME = "08:30";
const AGENDA_PAGE = 100;
const AGENDA_PAGES_MAX = 10;

const SUMMARY_TAGS = ["email", "resumo"];
const ARTIFACT_TAGS = ["email", "resumo-diario"];

/** Um resumo com ao menos um titulo `##` e um `email_summary` (as fichas); sem titulo, e so um texto: nenhum e-mail novo. */
function hasSections(markdown: string): boolean {
  return /^##\s+\S/m.test(markdown);
}

/**
 * Guarda o resumo dos e-mails do dia (spec #321, ticket #330): a tarefa "Ler e-mails do dia" (a fazer, 08:00 as 08:30) com
 * o artefato do resumo ligado a ela, numa transacao so. A chave e o dia (no fuso das tarefas) da pessoa: rodar de novo
 * no mesmo dia encontra a tarefa e atualiza o resumo no lugar de criar outro par. Quem decide o titulo, o horario, as
 * etiquetas e o tipo e este caso de uso, e nao o prompt: o chat e a tarefa agendada gravam a mesma coisa.
 */
export class SaveEmailSummaryUseCase {
  /** Duas gravacoes da mesma pessoa esperam uma pela outra: sem isso, cada uma criaria o seu par do dia. */
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(
    private readonly cards: Pick<TaskCardQuery, "agenda">,
    private readonly artifacts: Pick<ArtifactRepository, "findByIds">,
    private readonly artifactBuilder: ArtifactBuilder,
    private readonly createTask: Pick<CreateTaskUseCase, "prepare">,
    private readonly batchWriter: EntityBatchWriter,
  ) {}

  execute(markdown: string, userId: string, now: Date, writer?: ArtifactModel): Promise<DailyReadingResult> {
    const previous = this.queues.get(userId) ?? Promise.resolve();
    const result = previous.catch(() => undefined).then(() => this.save(markdown.trim(), userId, now, writer));
    this.queues.set(userId, result);
    const release = () => {
      if (this.queues.get(userId) === result) this.queues.delete(userId);
    };
    result.then(release, release);
    return result;
  }

  private async save(markdown: string, userId: string, now: Date, writer?: ArtifactModel): Promise<DailyReadingResult> {
    const day = dayKeyOf(now, TASK_TIME_ZONE);
    const name = emailSummaryTitle(day);
    const article = { type: hasSections(markdown) ? ("email_summary" as const) : ("text" as const), name, data: { body: `${markdown}\n` } };
    const signed = (artifact: Artifact) => (writer ? artifact.writtenBy(writer) : artifact);

    const existing = await this.taskOf(userId, day);
    if (!existing) {
      const actor = { userId };
      const prepared = await this.createTask.prepare(
        {
          name: EMAIL_SUMMARY_TASK_NAME, status: "todo", priority: "medium", tags: SUMMARY_TAGS,
          startedAt: zonedTimeAt(day, START_TIME, TASK_TIME_ZONE).toISOString(),
          estimatedFinishAt: zonedTimeAt(day, FINISH_TIME, TASK_TIME_ZONE).toISOString(),
          artifacts: [{ ...article, tags: ARTIFACT_TAGS }],
        },
        actor,
      );
      const [artifact] = prepared.artifacts;
      if (!artifact) throw new Error("A tarefa do resumo de e-mails nasceu sem o artefato");
      await this.batchWriter.commit(toEntityBatch({ ...prepared, artifacts: prepared.artifacts.map(signed) }));
      return { taskId: prepared.task.id, artifactId: artifact.id, taskCreated: true, artifactCreated: true };
    }

    const saved = await this.summaryOf(existing, userId);
    if (saved) {
      const revised = signed(saved.revise(article));
      await this.batchWriter.commit({
        userId, tasks: [], artifacts: [{ op: "update", entity: revised, expectedRevision: saved.revision }],
      });
      return { taskId: existing.id, artifactId: saved.id, taskCreated: false, artifactCreated: false };
    }

    // A tarefa do dia ficou sem o resumo (a pessoa o apagou): o resumo nasce nela, sem outra tarefa.
    const artifact = signed(await this.artifactBuilder.fromCreateInput(article, userId, now));
    const artifactLinks = [...existing.artifactLinks, { artifactId: artifact.id, relation: "creates" as const, fromRecurrence: false }];
    await this.batchWriter.commit({
      userId,
      tasks: [{ op: "update", entity: existing.revise({ artifactLinks }, now), expectedRevision: existing.revision }],
      artifacts: [{ op: "create", entity: artifact }],
    });
    return { taskId: existing.id, artifactId: artifact.id, taskCreated: false, artifactCreated: true };
  }

  /** A tarefa "Ler e-mails do dia" da pessoa que comeca no dia; com mais de uma, a que comeca mais cedo. */
  private async taskOf(userId: string, day: string): Promise<Task | undefined> {
    const found: Task[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < AGENDA_PAGES_MAX; page++) {
      const result = await this.cards.agenda({
        userId, from: zonedDayStart(day, TASK_TIME_ZONE), to: zonedDayEnd(day, TASK_TIME_ZONE), actor: "human", cursor, limit: AGENDA_PAGE,
      });
      for (const { task } of result.items) {
        if (task.name === EMAIL_SUMMARY_TASK_NAME && task.startedAt && dayKeyOf(task.startedAt, TASK_TIME_ZONE) === day) found.push(task);
      }
      cursor = result.nextCursor;
      if (!cursor) break;
    }
    return found.sort((left, right) => (left.startedAt as Date).getTime() - (right.startedAt as Date).getTime())[0];
  }

  /** O resumo ligado a tarefa: o artefato `email_summary` ou, no dia sem e-mail, o texto dele. */
  private async summaryOf(task: Task, userId: string): Promise<Artifact | undefined> {
    const ids = task.artifactLinks.map((link) => link.artifactId);
    if (ids.length === 0) return undefined;
    return (await this.artifacts.findByIds(ids)).find(
      (artifact) => artifact.userId === userId && (artifact.type === "email_summary" || artifact.type === "text"),
    );
  }
}
