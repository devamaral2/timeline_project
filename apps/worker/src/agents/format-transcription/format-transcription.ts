import {
  completeStructured,
  type JobContext,
  type JobHandler,
  LeaseLostError,
  ModelUnavailableError,
  resolveBuiltinModel,
  RunCancelledError,
  RunFailedError,
  type ModelSelection,
  type ResolvedModel,
  type RetryPolicy,
  StructuredCompletionError,
  WorkerShutdownError,
} from "@repo/agents";
import { agentRunPayloadSchemas } from "@repo/contracts/agent-runs";
import type { TranscriptionResult } from "@repo/contracts";
import { transcriptionResultSchema } from "@repo/contracts/schemas";
import { youtubeVideoLinkOf } from "@repo/contracts/youtube";
import { artifactModelOf, TIME_ZONE } from "@repo/domain";
import { dayKeyOf } from "@repo/timeline";
import type { z } from "zod";
import type { PlacedDocument, TranscriptionDocumentWriter } from "./document-writer";
import { bylineOf, composeTranscriptionDocument, paragraphs, type TranscriptionSummary } from "./transcription-document";
import { COMMENTS_SYSTEM, commentsPrompt, commentsReplySchema, FORMAT_SYSTEM, formatPrompt, formatReplySchema } from "./transcription-prompts";
import { composeVideoArticle, type VideoArticle } from "./video-article";

/** O tipo de execucao e de job que formata a transcricao entregue: e por ele que o worker acha este handler. */
export const TRANSCRIPTION_FORMAT_KIND = "transcription-format";

/** O Haiku 5.5 no esforco padrao dele (spec #39); nunca o modelo que o usuario escolheu no chat. */
export const FORMAT_MODEL = { provider: "anthropic", model: "claude-haiku-5-5", effort: "medium" } as const;

/** O orcamento de cada chamada: uma transcricao de horas leva dezenas de milhares de tokens de entrada. */
const CALL_TIMEOUT_MS = 5 * 60 * 1000;

/** A mensagem do documento quando a formatacao nao sai. O motivo e fechado: nunca o texto de um erro do provedor. */
const FORMAT_FAILED_TEXT = "Transcrição indisponível: a formatação do resultado falhou.";

/** O erro da execucao quando a formatacao falha: fixo, porque `agent_runs.error` chega ao cliente pela API. */
export const FORMAT_FAILED_MESSAGE = "A formatação da transcrição falhou";

export interface FormatTranscriptionOptions {
  /** Onde o documento e gravado em `app.db`. */
  writer: TranscriptionDocumentWriter;
  /** Como o modelo sai do catalogo; nos testes, o provedor roteirizado do pi. Padrao: o catalogo embutido do pi. */
  resolveModel?: (selection: ModelSelection) => Promise<ResolvedModel>;
  /** O orcamento de cada chamada ao modelo. */
  callTimeoutMs?: number;
  /** A repeticao de erros transitorios do provedor (padrao do `completeStructured`). */
  retry?: RetryPolicy;
}

/** O que a execucao devolve: o documento ficou pronto, ou o pedido nao esperava formatacao e nada foi feito. */
export type FormatTranscriptionResult =
  | { outcome: "completed"; artifactId: string; readingTaskId: string; commentsSummaryFailed: boolean }
  | { outcome: "skipped"; reason: "not_found" | "not_delivered" | "cancelled" };

/**
 * O handler `transcription-format` (spec #39, #46): o Haiku da nome aos falantes e escreve o resumo por topicos (chamada 1)
 * e o resumo dos comentarios (chamada 2, independente); o worker monta o documento com o texto das falas exatamente como o
 * servico local entregou e o poe na Leitura diaria do dia do pedido.
 *
 * O resultado cru vem da execucao `transcription` (`payload.transcriptionRunId`, `result`); o dia e o do pedido (a criacao
 * dela). Falha na chamada 1 (qualquer falha do modelo): o documento diz que falhou, a leitura volta para a fazer e a
 * execucao falha, sem retentar. Falha na chamada 2: o documento sai sem a secao. Execucao cancelada, worker desligando ou
 * lease perdido: nada e gravado em `app.db`.
 */
export function createFormatTranscriptionHandler(options: FormatTranscriptionOptions): JobHandler {
  const resolveModel = options.resolveModel ?? resolveBuiltinModel;

  return async (context) => {
    const { run, store, fence, signal, job } = context;
    const payload = agentRunPayloadSchemas[TRANSCRIPTION_FORMAT_KIND].safeParse(run.payload);
    if (!payload.success) throw new RunFailedError("The run payload needs a transcriptionRunId and an artifactId", false);
    const { transcriptionRunId, artifactId } = payload.data;

    const update = (type: string, data: unknown) => store.log.append(run.id, [{ type, payload: data }], fence);

    const source = await store.runs.get(transcriptionRunId);
    const skipped = (reason: "not_found" | "not_delivered" | "cancelled"): FormatTranscriptionResult => ({ outcome: "skipped", reason });
    if (!source || source.userId !== run.userId || source.kind !== "transcription") {
      await update("progress", { text: "A transcrição do pedido não foi encontrada: nada a formatar" });
      return skipped("not_found");
    }
    if (source.status === "cancelled") {
      await update("progress", { text: "O pedido de transcrição foi cancelado: nada a formatar" });
      return skipped("cancelled");
    }
    if (source.status !== "succeeded") {
      await update("progress", { text: "A transcrição ainda não foi entregue: nada a formatar" });
      return skipped("not_delivered");
    }
    const parsed = transcriptionResultSchema.safeParse(source.result);
    const link = youtubeVideoLinkOf(String((source.payload as { url?: unknown } | null)?.url ?? ""));
    if (!parsed.success || !link) throw new RunFailedError("The transcription run carries no valid result or video link", false);
    const result: TranscriptionResult = parsed.data;
    const video = { url: link.canonical, videoId: link.id };
    const day = dayKeyOf(source.createdAt, TIME_ZONE);
    const segments = result.segments.filter((segment) => segment.text.trim());

    const place = (article: VideoArticle, writer?: { provider: string; model: string }) =>
      options.writer.place({
        userId: run.userId, runId: run.id, day, artifactId, article,
        ...(writer ? { writer: artifactModelOf(writer.provider, writer.model) } : {}),
      });
    const articleOf = (markdown: string) => composeVideoArticle(video, markdown, { title: result.video.title, byline: bylineOf(result.video.channel) });

    const ask = async <S extends z.ZodType>(schema: S, toolName: string, system: string, user: string, resolved: ResolvedModel) =>
      (
        await completeStructured({
          model: resolved,
          system,
          messages: [{ role: "user", content: user }],
          schema,
          toolName,
          effort: FORMAT_MODEL.effort,
          signal,
          timeoutMs: options.callTimeoutMs ?? CALL_TIMEOUT_MS,
          // Uma resposta fora do schema falha o pedido (como o gateway da API): sem segunda chance.
          maxAttempts: 1,
          ...(options.retry ? { retry: options.retry } : {}),
          run: { store, runId: run.id, fence },
        })
      ).value as z.output<S>;

    /** A falha da formatacao: o documento diz que nao saiu, a leitura volta para a fazer e a execucao falha sem retentar. */
    const fail = async (): Promise<never> => {
      signal.throwIfAborted();
      await place(articleOf(FORMAT_FAILED_TEXT));
      throw new RunFailedError(FORMAT_FAILED_MESSAGE, false);
    };

    /** Depois de gravar o documento, nada o troca pelo aviso de falha: o que falhar dai em diante so repete a execucao. */
    let placedDocument = false;

    try {
      await update("progress", { text: "Formatando a transcrição" });

      let resolved: ResolvedModel;
      let format: TranscriptionSummary;
      try {
        resolved = await resolveModel({ provider: FORMAT_MODEL.provider, model: FORMAT_MODEL.model });
        format = await ask(formatReplySchema, "transcription_format", FORMAT_SYSTEM, formatPrompt(result, segments), resolved);
      } catch (error) {
        if (signal.aborted) throw signal.reason ?? error;
        if (isStopSignal(error)) throw error;
        if (error instanceof StructuredCompletionError || error instanceof ModelUnavailableError) return await fail();
        throw error;
      }

      let commentsSummary: string | undefined;
      let commentsSummaryFailed = false;
      if (result.comments.length > 0) {
        try {
          const reply = await ask(commentsReplySchema, "comments_summary", COMMENTS_SYSTEM, commentsPrompt(result), resolved);
          commentsSummary = paragraphs(reply.summary).join("\n\n");
          if (!commentsSummary) throw new Error("empty summary");
        } catch (error) {
          if (signal.aborted) throw signal.reason ?? error;
          if (isStopSignal(error)) throw error;
          // So a secao some: o motivo do provedor nao vai a lugar nenhum.
          commentsSummary = undefined;
          commentsSummaryFailed = true;
          await update("progress", { text: "O resumo dos comentários falhou: o documento sai sem ele" });
        }
      }

      signal.throwIfAborted();
      const markdown = composeTranscriptionDocument(video.videoId, result, segments, format, commentsSummary);
      const article = articleOf(markdown);
      const placed = await place(article, FORMAT_MODEL);
      placedDocument = true;
      if (placed.changed) await recordTouched(update, placed, article.name);
      return { outcome: "completed", artifactId: placed.artifactId, readingTaskId: placed.readingTaskId, commentsSummaryFailed } satisfies FormatTranscriptionResult;
    } catch (error) {
      // O job que esgota as tentativas nao fica com o documento provisorio para sempre: na ultima, o aviso de falha.
      if (!placedDocument && !signal.aborted && !isStopSignal(error) && !(error instanceof RunFailedError) && isLastAttempt(job)) {
        await place(articleOf(FORMAT_FAILED_TEXT)).catch(() => undefined);
      }
      throw error;
    }
  };
}

/** O fim que o worker decide (cancelamento, desligamento, lease perdido): nunca vira falha do modelo nem aviso no documento. */
const isStopSignal = (error: unknown) =>
  error instanceof LeaseLostError || error instanceof RunCancelledError || error instanceof WorkerShutdownError;

const isLastAttempt = (job: JobContext["job"]) => job.attempts >= job.maxAttempts;

/** O que a execucao tocou em `app.db`: o documento e a leitura do dia, com o nome (a tela mostra sem consultar). */
async function recordTouched(
  update: (type: string, data: unknown) => Promise<unknown>,
  placed: PlacedDocument,
  documentName: string,
): Promise<void> {
  await update("entity.touched", {
    kind: "artifact", id: placed.artifactId, name: documentName, artifactType: "youtube_transcript",
    operation: placed.artifactCreated ? "create" : "update", linkedTo: [{ kind: "task", id: placed.readingTaskId }],
  });
  await update("entity.touched", {
    kind: "task", id: placed.readingTaskId, name: "Leitura diária",
    operation: placed.readingCreated ? "create" : "update", linkedTo: [{ kind: "artifact", id: placed.artifactId }],
  });
}
