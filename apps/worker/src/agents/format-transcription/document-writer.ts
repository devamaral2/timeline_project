import { Artifact, type ArtifactModel, TIME_ZONE, Task } from "@repo/domain";
import { SqliteArtifactRepository, SqliteEntityBatchWriter, SqliteTaskCardQuery } from "@repo/domain/persistence";
import type { SqliteDatabase } from "@repo/sqlite";
import { dayKeyOf, zonedDayEnd, zonedDayStart, zonedTimeAt } from "@repo/timeline";
import { agentWriteKey } from "../domain-capability/domain-capability";
import { DAILY_READING_TASK_NAME, isDailyReadingName, readingSourceOf, type VideoArticle } from "./video-article";

/**
 * A identidade da escrita do documento dentro da execucao: a chave de idempotencia do documento que nasce e (com
 * `slot` 1) a da leitura que nasce. Uma execucao grava um documento so, entao nao ha `toolCallId` a usar.
 */
export const DOCUMENT_KEY = "transcription-document";

export interface PlaceDocumentInput {
  userId: string;
  /** A execucao `transcription-format`: vai em `created_by_run_id` do que nascer. */
  runId: string;
  /** O dia do pedido (`AAAA-MM-DD`): e a Leitura diaria dele que recebe o documento. */
  day: string;
  /** O documento que o pedido ja tem (o provisorio). Se ele ainda existe na leitura, e ele que se atualiza. */
  artifactId: string;
  article: VideoArticle;
  /** A IA que escreveu o documento; ausente no aviso de falha, que ninguem escreveu. */
  writer?: ArtifactModel;
}

/** Onde o documento ficou. */
export interface PlacedDocument {
  readingTaskId: string;
  readingCreated: boolean;
  artifactId: string;
  artifactCreated: boolean;
  /** O nome com que o documento ficou: o do video, ou o que a pessoa deu. */
  name: string;
  /** Falso: o documento ja estava assim (a escrita repetida) e nada foi gravado. */
  changed: boolean;
}

/**
 * A porta de escrita do documento da transcricao em `app.db`: a unica coisa que o handler grava fora do `agents.db`. O
 * worker nao importa a API, entao o `DailyReadingGate` dela nao esta ao alcance; esta porta o substitui no que a
 * formatacao usa. A capability de dominio (S06) pode trocar a implementacao sem tocar no handler.
 */
export interface TranscriptionDocumentWriter {
  place(input: PlaceDocumentInput): Promise<PlacedDocument>;
}

export interface DomainDocumentWriterOptions {
  appDatabase: SqliteDatabase;
  clock?: () => Date;
}

const AGENDA_PAGE = 100;
const AGENDA_PAGES_MAX = 10;
/** A hora do dia em que a leitura nova fica marcada. */
const DAILY_READING_TIME = "18:00";
const TEXT_TYPES = new Set(["text", "web_page", "youtube_transcript", "whatsapp_summary"]);

/**
 * A implementacao sobre os repositorios do dominio. Leitura e documento vao num lote so (`SqliteEntityBatchWriter`): ou os
 * dois mudam, ou nenhum. O que nasce leva `created_by_run_id` e a chave de idempotencia; o que ja existe e atualizado no
 * lugar e conserva a proveniencia de quem o criou. Sem a materializacao de series da API: uma ocorrencia de "Leitura
 * diaria" ainda nao gerada para um dia que ja passou nao e vista, e a leitura nasce de novo.
 */
export function createDomainDocumentWriter(options: DomainDocumentWriterOptions): TranscriptionDocumentWriter {
  const clock = options.clock ?? (() => new Date());
  const cards = new SqliteTaskCardQuery(options.appDatabase);
  const artifacts = new SqliteArtifactRepository(options.appDatabase);
  const batch = new SqliteEntityBatchWriter(options.appDatabase);

  /** A "Leitura diaria" da pessoa que comeca no dia; com mais de uma, a que comeca mais cedo. */
  async function readingOf(userId: string, day: string): Promise<Task | undefined> {
    const from = zonedDayStart(day, TIME_ZONE);
    const to = zonedDayEnd(day, TIME_ZONE);
    const found: Task[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < AGENDA_PAGES_MAX; page++) {
      const result = await cards.agenda({ userId, from, to, cursor, limit: AGENDA_PAGE });
      for (const { task } of result.items) {
        if (task.startedAt && dayKeyOf(task.startedAt, TIME_ZONE) === day && isDailyReadingName(task.name)) found.push(task);
      }
      cursor = result.nextCursor;
      if (!cursor) break;
    }
    return found.sort((left, right) => (left.startedAt as Date).getTime() - (right.startedAt as Date).getTime())[0];
  }

  /** O documento do pedido na leitura: o indicado ou, sem ele, o que guarda a mesma fonte. */
  async function articleOf(reading: Task, input: PlaceDocumentInput): Promise<Artifact | undefined> {
    const ids = reading.artifactLinks.map((link) => link.artifactId);
    if (ids.length === 0) return undefined;
    const texts = (await artifacts.findByIds(ids)).filter((artifact) => artifact.userId === input.userId && TEXT_TYPES.has(artifact.type));
    return (
      texts.find((artifact) => artifact.id === input.artifactId) ??
      texts.find((artifact) => readingSourceOf((artifact.data as { body: string }).body) === input.article.sourceUrl)
    );
  }

  return {
    async place(input) {
      const now = clock();
      const { article, userId, runId } = input;
      const signed = (artifact: Artifact) => (input.writer ? artifact.writtenBy(input.writer) : artifact);
      const fresh = () =>
        signed(
          Artifact.create({
            userId, name: article.name, type: article.type, data: { body: article.body },
            createdByRunId: runId, idempotencyKey: agentWriteKey(runId, DOCUMENT_KEY),
          }),
        );

      const reading = await readingOf(userId, input.day);
      if (!reading) {
        const artifact = fresh();
        const created = Task.create({
          userId, name: DAILY_READING_TASK_NAME, status: "todo", startedAt: zonedTimeAt(input.day, DAILY_READING_TIME, TIME_ZONE),
          artifactLinks: [{ artifactId: artifact.id, relation: "creates", fromRecurrence: false }],
          createdByRunId: runId, idempotencyKey: agentWriteKey(runId, DOCUMENT_KEY, 1), now,
        });
        const result = await batch.commit({ userId, origin: "tool", artifacts: [{ op: "create", entity: artifact }], tasks: [{ op: "create", entity: created }] });
        const replayed = result.replayed;
        return {
          readingTaskId: replayed?.tasks[0]?.id ?? created.id,
          readingCreated: !replayed,
          artifactId: replayed?.artifacts[0]?.id ?? artifact.id,
          artifactCreated: !replayed,
          name: article.name,
          changed: !replayed,
        };
      }

      const saved = await articleOf(reading, input);
      if (saved) {
        const body = (saved.data as { body?: string }).body;
        // O nome que a pessoa deu, na extensao ou no app, fica: a entrega so troca o provisorio.
        const name = saved.name === article.provisionalName ? article.name : saved.name;
        if (body === article.body && saved.name === name) {
          return { readingTaskId: reading.id, readingCreated: false, artifactId: saved.id, artifactCreated: false, name, changed: false };
        }
        const revised = signed(saved.revise({ type: article.type, name, data: { body: article.body } }));
        await batch.commit({
          userId, origin: "tool",
          tasks: [{ op: "update", entity: reading.revise({ status: "todo", finishedAt: null }, now), expectedRevision: reading.revision }],
          artifacts: [{ op: "update", entity: revised, expectedRevision: saved.revision }],
        });
        return { readingTaskId: reading.id, readingCreated: false, artifactId: saved.id, artifactCreated: false, name, changed: true };
      }

      const artifact = fresh();
      const artifactLinks = [...reading.artifactLinks, { artifactId: artifact.id, relation: "creates" as const, fromRecurrence: false }];
      const result = await batch.commit({
        userId, origin: "tool",
        tasks: [{ op: "update", entity: reading.revise({ artifactLinks, status: "todo", finishedAt: null }, now), expectedRevision: reading.revision }],
        artifacts: [{ op: "create", entity: artifact }],
      });
      const replayed = result.replayed?.artifacts[0];
      return {
        readingTaskId: reading.id, readingCreated: false, artifactId: replayed?.id ?? artifact.id, artifactCreated: !replayed, name: article.name, changed: !replayed,
      };
    },
  };
}
