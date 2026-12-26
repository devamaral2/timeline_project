import { sanitizeEntries } from "@repo/sanitizer";
import {
  completeStructured,
  type JobContext,
  type JobHandler,
  LeaseLostError,
  type RetryPolicy,
  RunCancelledError,
  RunFailedError,
  StructuredCompletionError,
  WorkerShutdownError,
} from "@repo/agents";
import type { TranscriptionResult } from "@repo/contracts";
import { agentRunPayloadSchemas } from "@repo/contracts/agent-runs";
import { transcriptionResultSchema } from "@repo/contracts/schemas";
import { youtubeVideoLinkOf } from "@repo/contracts/youtube";
import { artifactModelOf, TIME_ZONE } from "@repo/domain";
import { dayKeyOf } from "@repo/timeline";
import type { z } from "zod";
import { addressOf, ContentWithheldError, PromptInjectionError } from "../injection-guard/guard";
import { createJobTripwire } from "../injection-guard/job-guard";
import { checkerModel } from "../model-choice/checker";
import { type PersonRun, type PersonRunOptions, withPersonModel } from "../model-choice/person-run";
import type { PlacedDocument, TranscriptionDocumentWriter } from "./document-writer";
import { bylineOf, composeTranscriptionDocument, paragraphs, type TranscriptionSummary } from "./transcription-document";
import { COMMENTS_SYSTEM, commentsPrompt, commentsReplySchema, FORMAT_SYSTEM, formatPrompt, formatReplySchema } from "./transcription-prompts";
import { composeVideoArticle, type VideoArticle } from "./video-article";

/** O tipo de execucao e de job que formata a transcricao entregue: e por ele que o worker acha este handler. */
export const TRANSCRIPTION_FORMAT_KIND = "transcription-format";

/** O orcamento de cada chamada: uma transcricao de horas leva dezenas de milhares de tokens de entrada. */
const CALL_TIMEOUT_MS = 5 * 60 * 1000;

/** A mensagem do documento quando a formatacao nao sai. O motivo e fechado: nunca o texto de um erro do provedor. */
const FORMAT_FAILED_TEXT = "Transcrição indisponível: a formatação do resultado falhou.";

/** O erro da execucao quando a formatacao falha: fixo, porque `agent_runs.error` chega ao cliente pela API. */
export const FORMAT_FAILED_MESSAGE = "A formatação da transcrição falhou";

export interface FormatTranscriptionOptions extends PersonRunOptions {
  /** Onde o documento e gravado em `app.db`. */
  writer: TranscriptionDocumentWriter;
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
 * O handler `transcription-format` (spec #39, #46): o modelo padrao de quem pediu (spec #434) da nome aos falantes e escreve o
 * resumo por topicos (chamada 1)
 * e o resumo dos comentarios (chamada 2, independente); o worker monta o documento com o texto das falas exatamente como o
 * servico local entregou e o poe na Leitura diaria do dia do pedido.
 *
 * O resultado cru vem da execucao `transcription` (`payload.transcriptionRunId`, `result`); o dia e o do pedido (a criacao
 * dela). Falha na chamada 1 (qualquer falha do modelo): o documento diz que falhou, a leitura volta para a fazer e a
 * execucao falha, sem retentar; sem modelo da pessoa (sem chave, recusada, aposentado), o erro da execucao e o proprio. Falha na chamada 2: o documento sai sem a secao. Execucao cancelada, worker desligando ou
 * lease perdido: nada e gravado em `app.db`.
 */
export function createFormatTranscriptionHandler(options: FormatTranscriptionOptions): JobHandler {
  return async (context) => {
    const { run, store, fence, signal, job } = context;
    const payload = agentRunPayloadSchemas[TRANSCRIPTION_FORMAT_KIND].safeParse(run.payload);
    if (!payload.success) throw new RunFailedError("The run payload needs a transcriptionRunId and an artifactId", false);
    const { transcriptionRunId, artifactId } = payload.data;

    const update = (type: string, data: unknown) => store.log.append(run.id, sanitizeEntries([{ type, payload: data }]), fence);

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
    // Daqui em diante a execucao le a fala e o titulo do video: conteudo de fora (ADR 0082).
    await store.runs.markOutsideRead(run.id);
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

    const ask = async <S extends z.ZodType>(schema: S, toolName: string, system: string, user: string, person: PersonRun) =>
      (
        await completeStructured({
          model: person.model,
          system,
          messages: [{ role: "user", content: user }],
          schema,
          toolName,
          effort: person.choice.effort,
          signal: person.signal,
          timeoutMs: options.callTimeoutMs ?? CALL_TIMEOUT_MS,
          // Uma resposta fora do schema falha o pedido (como o gateway da API): sem segunda chance.
          maxAttempts: 1,
          ...(options.retry ? { retry: options.retry } : {}),
          run: { store, runId: run.id, fence },
        })
      ).value as z.output<S>;

    /** A falha da formatacao: o documento diz que nao saiu, a leitura volta para a fazer e a execucao falha sem retentar. */
    const fail = async (error = new RunFailedError(FORMAT_FAILED_MESSAGE, false)): Promise<never> => {
      signal.throwIfAborted();
      await place(articleOf(FORMAT_FAILED_TEXT));
      throw error;
    };

    /** Depois de gravar o documento, nada o troca pelo aviso de falha: o que falhar dai em diante so repete a execucao. */
    let placedDocument = false;

    try {
      await update("progress", { text: "Formatando a transcrição" });

      const written = await withPersonModel(options, context, async (person) => {
        // A fala e os comentarios do video sao texto de terceiros: passam pela conferencia antes do modelo da pessoa. O sim para a
        // execucao (o documento diz que nao saiu); sem resposta do modelo de conferencia, o texto fica retido.
        const tripwire = createJobTripwire(context, { model: checkerModel(options, context.run.userId, person.keys), mask: person.keys.mask });
        const origin = { source: "web", tool: "transcription-format", ...(addressOf({ url: video.url }) ? { address: addressOf({ url: video.url }) } : {}) } as const;
        const screened: PersonRun = { ...person, signal: AbortSignal.any([person.signal, tripwire.signal]) };

        let format: TranscriptionSummary;
        try {
          const formatText = formatPrompt(result, segments);
          await tripwire.require(formatText, origin, screened.signal);
          format = await ask(formatReplySchema, "transcription_format", FORMAT_SYSTEM, formatText, screened);
        } catch (error) {
          if (person.signal.aborted) throw person.signal.reason ?? error;
          if (isStopSignal(error)) throw error;
          if (error instanceof StructuredCompletionError) return await fail();
          if (error instanceof PromptInjectionError || error instanceof ContentWithheldError) return await fail(error);
          throw error;
        }

        let commentsSummary: string | undefined;
        let commentsSummaryFailed = false;
        if (result.comments.length > 0) {
          try {
            const commentsText = commentsPrompt(result);
            await tripwire.require(commentsText, { ...origin, tool: "transcription-comments" }, screened.signal);
            const reply = await ask(commentsReplySchema, "comments_summary", COMMENTS_SYSTEM, commentsText, screened);
            commentsSummary = paragraphs(reply.summary).join("\n\n");
            if (!commentsSummary) throw new Error("empty summary");
          } catch (error) {
            if (person.signal.aborted) throw person.signal.reason ?? error;
            if (isStopSignal(error)) throw error;
            // Comentarios com prompt injection param a execucao inteira; so a secao some quando a conferencia nao respondeu.
            if (error instanceof PromptInjectionError) return await fail(error);
            // So a secao some: o motivo do provedor nao vai a lugar nenhum.
            commentsSummary = undefined;
            commentsSummaryFailed = true;
            await update("progress", { text: "O resumo dos comentários falhou: o documento sai sem ele" });
          }
        }
        return { format, commentsSummary, commentsSummaryFailed, writer: person.choice };
      }, undefined, transcriptionRunId).catch(async (error: unknown) => {
        // Sem modelo da pessoa (nao escolhido, sem chave, recusada, aposentado): o documento diz que nao saiu, com o erro proprio.
        if (!signal.aborted && error instanceof RunFailedError && /^(model|free)_[a-z_]+:/.test(error.message)) return await fail(error);
        throw error;
      });
      const { format, commentsSummary, commentsSummaryFailed, writer } = written;

      signal.throwIfAborted();
      const markdown = composeTranscriptionDocument(video.videoId, result, segments, format, commentsSummary);
      const article = articleOf(markdown);
      const placed = await place(article, writer);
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
