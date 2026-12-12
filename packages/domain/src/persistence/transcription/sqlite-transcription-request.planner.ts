import { youtubeVideoLinkOf } from "@repo/contracts/youtube";
import { c, rowDecoder, sql } from "@repo/sqlite";
import { dayKeyOf, zonedDayEnd, zonedDayStart, zonedTimeAt } from "@repo/timeline";
import { Artifact } from "../../artifacts/entities/artifact.entity";
import type { ArtifactRepository } from "../../artifacts/ports/artifact-repository";
import type { TranscriptionRequestPlan, TranscriptionRequestPlanner } from "../../agent/ports/transcription-planner";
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
import { IN_PROGRESS } from "../tasks/agent-status-sql";
import { enqueueJobInTransaction, type JobTransaction } from "../jobs/job-context";
import type { Db, Tx } from "../shared/tx";

/** O job que o servico local de transcricao reserva por HTTP (ADR 0013); o worker interno nao o pega. */
const TRANSCRIPTION_JOB = "video-transcription";
/** A hora do dia em que a Leitura diaria nova fica marcada. */
const DAILY_READING_TIME = "18:00";
const AGENDA_PAGE = 100;
/** Um dia com mais paginas de agenda do que isto nao existe; o teto so impede um laco sem fim. */
const AGENDA_PAGES_MAX = 10;

const openRow = rowDecoder({ id: c.text, data: c.json<{ readingTaskId?: string; artifactId?: string }>() });

export interface TranscriptionPlannerDependencies {
  db: Db;
  taskCards: Pick<TaskCardQuery, "agenda">;
  artifacts: Pick<ArtifactRepository, "findByIds">;
  /** A serie "Leitura diaria" de quem a tem gera a leitura do dia: e gerada antes de procurar. Ausente, nao ha series. */
  recurrences?: Pick<RecurrenceRepository, "listPendingMaterialization" | "listExceptions" | "materialize">;
  clock?: () => Date;
}

/**
 * Prepara o pedido de transcricao de um video guardado pelo agente, como `RequestTranscriptionUseCase` e a `DailyReadingGate`
 * da API faziam, mas sem gravar: tudo entra no lote do agente. O documento "Transcricao na fila" entra na Leitura diaria do
 * dia (a que a pessoa tem ou uma nova, as 18h) e a tarefa de agente `save_content_with_transcription` espera o servico local,
 * com o job dele enfileirado na mesma transacao. O mesmo video no mesmo dia, com o pedido ainda aberto, devolve esse pedido.
 */
export class SqliteTranscriptionRequestPlanner implements TranscriptionRequestPlanner {
  constructor(private readonly dependencies: TranscriptionPlannerDependencies) {}

  async plan(input: Parameters<TranscriptionRequestPlanner["plan"]>[0]): Promise<TranscriptionRequestPlan> {
    const { userId } = input;
    const video = youtubeVideoLinkOf(input.url);
    const article = video && composeVideoArticle({ url: video.canonical, videoId: video.id }, TRANSCRIPTION_QUEUED_TEXT);
    if (!video || !article) throw new Error("The address is not a YouTube video");
    const day = dayKeyOf(input.now, TIME_ZONE);

    const open = await this.findOpen(userId, video.canonical, day);
    if (open) {
      const [document] = await this.dependencies.artifacts.findByIds([open.artifactId]);
      return { artifactId: open.artifactId, artifactName: document?.name ?? article.name, requestId: open.requestId, readingTaskId: open.readingTaskId, open: true, artifacts: [], tasks: [] };
    }

    const reading = await this.readingOf(userId, day);
    const saved = reading ? await this.documentOf(reading, article.sourceUrl, userId) : undefined;
    const provenance = { createdByRunId: input.runId, idempotencyKey: input.artifactKey };
    const projectId = input.projectId;

    let artifact: Artifact;
    const artifacts: StagedChange<Artifact>[] = [];
    const tasks: StagedChange<Task>[] = [];
    let readingTask: Task;
    let readingCreated = false;
    if (saved) {
      // O mesmo video ja esta na Leitura diaria: o documento dele e atualizado, como uma pagina guardada de novo.
      artifact = saved.revise({ type: article.type, name: article.name, data: { body: article.body }, ...(projectId ? { projectId } : {}) });
      artifacts.push({ op: "update", entity: artifact, expectedRevision: saved.revision });
    } else {
      artifact = Artifact.create({
        userId, type: article.type, name: article.name, data: { body: article.body }, projectId, ...provenance,
      });
      artifacts.push({ op: "create", entity: artifact });
    }
    const artifactRelation = saved ? ("updates" as const) : ("creates" as const);

    if (!reading) {
      readingCreated = true;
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

    const request = Task.create({
      userId,
      actor: "agent",
      kind: "save_content_with_transcription",
      status: "awaiting_transcription",
      name: `Transcrição do vídeo ${video.id}`,
      startedAt: input.now,
      data: { url: video.canonical, day, videoId: video.id, readingTaskId: readingTask.id, artifactId: artifact.id },
      artifactLinks: [{ artifactId: artifact.id, relation: artifactRelation, fromRecurrence: false }],
      createdByRunId: input.runId,
      idempotencyKey: input.requestKey,
    });
    tasks.push({ op: "create", entity: request });

    const relation = readingCreated ? "generates" : "updates";
    return {
      artifactId: artifact.id,
      artifactName: artifact.name,
      requestId: request.id,
      readingTaskId: readingTask.id,
      open: false,
      artifacts,
      tasks,
      afterWrite: async (tx) => {
        await (tx as Tx).execute(sql`
          INSERT INTO task_task_relation (from_task_id, to_task_id, relation)
          VALUES (${request.id}, ${readingTask.id}, ${relation})
          ON CONFLICT DO NOTHING`);
        await enqueueJobInTransaction(tx as JobTransaction, {
          kind: TRANSCRIPTION_JOB,
          userId,
          actorId: userId,
          taskId: request.id,
          payload: { requestId: request.id },
          dedupeKey: request.id,
        });
      },
    };
  }

  /** O pedido do mesmo video, no mesmo dia, ainda esperando o servico local ou a formatacao. */
  private async findOpen(userId: string, url: string, day: string) {
    const row = await this.dependencies.db.get(sql`
      SELECT id, data FROM tasks
      WHERE user_id = ${userId} AND kind = 'save_content_with_transcription'
        AND status IN ${IN_PROGRESS} AND deleted_at IS NULL
        AND data->>'url' = ${url} AND data->>'day' = ${day}
      ORDER BY id DESC LIMIT 1`, openRow);
    if (!row?.data.readingTaskId || !row.data.artifactId) return undefined;
    return { requestId: row.id, readingTaskId: row.data.readingTaskId, artifactId: row.data.artifactId };
  }

  /** A "Leitura diaria" de pessoa que comeca no dia; com mais de uma, a que comeca mais cedo. */
  private async readingOf(userId: string, day: string): Promise<Task | undefined> {
    const { taskCards, artifacts, recurrences, clock, db: _db } = this.dependencies;
    const from = zonedDayStart(day, TIME_ZONE);
    const to = zonedDayEnd(day, TIME_ZONE);
    // A ocorrencia do dia de uma serie so existe depois de gerada.
    if (recurrences) await materializeRecurrences({ recurrences, artifacts, clock }, userId, to);

    const found: Task[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < AGENDA_PAGES_MAX; page++) {
      const result = await taskCards.agenda({ userId, from, to, actor: "human", cursor, limit: AGENDA_PAGE });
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
