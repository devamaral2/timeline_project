import { youtubeVideoLinkOf } from "@repo/contracts/youtube";
import { dayKeyOf, zonedDayEnd, zonedDayStart, zonedTimeAt } from "@repo/timeline";
import { Artifact } from "../../artifacts/entities/artifact.entity";
import type { ArtifactRepository } from "../../artifacts/ports/artifact-repository";
import type { TranscriptionRequestPlan, TranscriptionRequestPlanner, TranscriptionRunsPort } from "../../agent/ports/transcription-planner";
import type { StagedChange } from "../../agent/ports/entity-batch-writer";
import type { RecurrenceRepository } from "../../recurrences/ports/recurrence-repository";
import { materializeRecurrences } from "../../recurrences/services/materialize-recurrences";
import { Task } from "../../tasks/entities/task.entity";
import type { TaskCardQuery } from "../../tasks/ports/task-card-query";
import { TIME_ZONE } from "../../time-zone";
import {
  DAILY_READING_TASK_NAME,
  TRANSCRIPTION_QUEUED_TEXT,
  composeVideoArticle,
  isDailyReadingName,
  readingSourceOf,
} from "../../transcription/reading-article";

/** A hora do dia em que a Leitura diaria nova fica marcada. */
const DAILY_READING_TIME = "18:00";
const AGENDA_PAGE = 100;
/** Um dia com mais paginas de agenda do que isto nao existe; o teto so impede um laco sem fim. */
const AGENDA_PAGES_MAX = 10;

export interface TranscriptionPlannerDependencies {
  /** A execucao do pedido no `agents.db`: nasce antes do lote e e marcada como gravada depois dele. */
  runs: TranscriptionRunsPort;
  taskCards: Pick<TaskCardQuery, "agenda">;
  artifacts: Pick<ArtifactRepository, "findByIds">;
  /** A serie "Leitura diaria" de quem a tem gera a leitura do dia: e gerada antes de procurar. Ausente, nao ha series. */
  recurrences?: Pick<RecurrenceRepository, "listPendingMaterialization" | "listExceptions" | "materialize">;
  clock?: () => Date;
}

/**
 * Prepara o pedido de transcricao de um video guardado pelo agente, como `RequestTranscriptionUseCase` e a `DailyReadingGate`
 * da API faziam, mas sem gravar: tudo entra no lote do agente. O documento "Transcricao na fila" entra na Leitura diaria do
 * dia (a que a pessoa tem ou uma nova, as 18h) e o pedido e a execucao `transcription` do `agents.db` (#354), que o servico
 * local reserva depois que o lote confirma (D11: a execucao nasce antes, o documento nasce com o id dela em `created_by_run_id`
 * do chat, e ela so e liberada depois). O mesmo video no mesmo dia, com o pedido ainda aberto, devolve esse pedido.
 */
export class SqliteTranscriptionRequestPlanner implements TranscriptionRequestPlanner {
  constructor(private readonly dependencies: TranscriptionPlannerDependencies) {}

  async plan(input: Parameters<TranscriptionRequestPlanner["plan"]>[0]): Promise<TranscriptionRequestPlan> {
    const { userId } = input;
    const video = youtubeVideoLinkOf(input.url);
    const article = video && composeVideoArticle({ url: video.canonical, videoId: video.id }, TRANSCRIPTION_QUEUED_TEXT);
    if (!video || !article) throw new Error("The address is not a YouTube video");
    const day = dayKeyOf(input.now, TIME_ZONE);

    const opened = await this.dependencies.runs.open(userId, { url: video.canonical, videoId: video.id, day, originRunId: input.runId });
    const { placement } = opened;
    if (!opened.created && placement) {
      const [document] = await this.dependencies.artifacts.findByIds([placement.artifactId]);
      return { artifactId: placement.artifactId, artifactName: document?.name ?? article.name, requestId: opened.requestId, readingTaskId: placement.readingTaskId, open: true, artifacts: [], tasks: [] };
    }

    const reading = await this.readingOf(userId, day);
    const saved = reading ? await this.documentOf(reading, article.sourceUrl, userId) : undefined;
    const provenance = { createdByRunId: input.runId, idempotencyKey: input.artifactKey };
    const projectId = input.projectId;

    let artifact: Artifact;
    const artifacts: StagedChange<Artifact>[] = [];
    const tasks: StagedChange<Task>[] = [];
    let readingTask: Task;
    if (saved) {
      // O mesmo video ja esta na Leitura diaria: o documento dele e atualizado, como uma pagina guardada de novo.
      // O nome do artigo ainda e o provisorio: o que o documento tem fica.
      artifact = saved.revise({ type: article.type, data: { body: article.body }, ...(projectId ? { projectId } : {}) });
      artifacts.push({ op: "update", entity: artifact, expectedRevision: saved.revision });
    } else {
      artifact = Artifact.create({
        userId, type: article.type, name: article.name, data: { body: article.body }, projectId, ...provenance,
      });
      artifacts.push({ op: "create", entity: artifact });
    }

    if (!reading) {
      readingTask = Task.create({
        userId,
        name: DAILY_READING_TASK_NAME,
        status: "todo",
        startedAt: zonedTimeAt(day, DAILY_READING_TIME, TIME_ZONE),
        artifactLinks: [{ artifactId: artifact.id, relation: "creates", fromRecurrence: false }],
        createdByRunId: input.runId,
      });
      tasks.push({ op: "create", entity: readingTask });
    } else {
      const links = saved ? [...reading.artifactLinks] : [...reading.artifactLinks, { artifactId: artifact.id, relation: "creates" as const, fromRecurrence: false }];
      // Pôr qualquer coisa numa leitura que ja existe a devolve para a fazer e apaga a conclusao: ha o que ler de novo.
      readingTask = reading.revise({ artifactLinks: links, status: "todo", finishedAt: null }, input.now);
      tasks.push({ op: "update", entity: readingTask, expectedRevision: reading.revision });
    }

    return {
      artifactId: artifact.id,
      artifactName: artifact.name,
      requestId: opened.requestId,
      readingTaskId: readingTask.id,
      open: false,
      artifacts,
      tasks,
      afterCommit: async ({ replayed }) => {
        // Uma chamada reenviada nao e um pedido novo: a execucao que acabou de nascer para ela nao tem o que esperar.
        if (replayed && opened.created) await this.dependencies.runs.discard(userId, opened.requestId);
        else await this.placed(userId, opened.requestId, day, article.sourceUrl);
      },
    };
  }

  /**
   * Depois do lote: onde o documento e a leitura ficaram (o lote reenviado devolve os que ja existiam, entao se olha o banco e
   * nao o plano) e a execucao passa a esperar o servico local.
   */
  private async placed(userId: string, requestId: string, day: string, sourceUrl: string): Promise<void> {
    const reading = await this.readingOf(userId, day, false);
    const document = reading ? await this.documentOf(reading, sourceUrl, userId) : undefined;
    if (!reading || !document) return;
    await this.dependencies.runs.placed(userId, requestId, { readingTaskId: reading.id, artifactId: document.id });
  }

  /** A "Leitura diaria" de pessoa que comeca no dia; com mais de uma, a que comeca mais cedo. */
  private async readingOf(userId: string, day: string, materialize = true): Promise<Task | undefined> {
    const { taskCards, artifacts, recurrences, clock } = this.dependencies;
    const from = zonedDayStart(day, TIME_ZONE);
    const to = zonedDayEnd(day, TIME_ZONE);
    // A ocorrencia do dia de uma serie so existe depois de gerada.
    // Depois do lote nao se gera nada: uma serie nova do mesmo lote se materializaria ate hoje.
    if (recurrences && materialize) await materializeRecurrences({ recurrences, artifacts, clock }, userId, to);

    const found: Task[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < AGENDA_PAGES_MAX; page++) {
      const result = await taskCards.agenda({ userId, from, to, cursor, limit: AGENDA_PAGE });
      for (const { task } of result.items) {
        // A agenda traz tambem o que comecou antes e ainda toca o dia; a leitura do dia e a que comeca nele.
        if (task.startedAt && dayKeyOf(task.startedAt, TIME_ZONE) === day && isDailyReadingName(task.name)) found.push(task);
      }
      cursor = result.nextCursor;
      if (!cursor) break;
    }
    return found.sort((left, right) => (left.startedAt as Date).getTime() - (right.startedAt as Date).getTime())[0];
  }

  /** O documento da leitura que guarda esta mesma fonte: o video guardado de novo atualiza o dele em vez de nascer outro. */
  private async documentOf(reading: Task, sourceUrl: string, userId: string): Promise<Artifact | undefined> {
    const ids = reading.artifactLinks.map((link) => link.artifactId);
    if (ids.length === 0) return undefined;
    const texts = (await this.dependencies.artifacts.findByIds(ids)).filter(
      (artifact) => artifact.userId === userId && (artifact.type === "text" || artifact.type === "youtube_transcript"),
    );
    return texts.find((artifact) => readingSourceOf((artifact.data as { body: string }).body) === sourceUrl);
  }
}
