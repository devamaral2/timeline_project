import type {
  TranscriptionDeliveryInput,
  TranscriptionDeliveryResult,
  TranscriptionFailureCode,
  TranscriptionLeaseInput,
  TranscriptionLeaseResult,
  TranscriptionReservation,
} from "@repo/contracts";
import {
  TRANSCRIPTION_DELIVERY_MAX_BYTES,
  TranscriptionLeaseLostError,
  type TranscriptionRequestData,
  type TranscriptionRuns,
} from "./transcription-runs";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";
import { composeRequestArticle } from "./video-article";
import type { DailyReadingGate } from "../tasks/daily-reading.gate";

/** O que o documento diz enquanto a transcricao nao chega. */
export const TRANSCRIPTION_QUEUED_TEXT = "Transcrição na fila";

/** O que o documento diz de cada falha, em palavras de quem lê. O motivo é o código fechado, nunca a mensagem do `yt-dlp`. */
const FAILURE_TEXT: Record<TranscriptionFailureCode, string> = {
  too_large: "o vídeo é grande demais para transcrever.",
  private: "o vídeo é privado.",
  unavailable: "o vídeo não está disponível.",
  no_audio: "o vídeo não tem áudio para transcrever.",
  failed: "a transcrição falhou.",
};

/**
 * O lado da API das três operações do serviço local (spec #39): reservar o
 * próximo pedido, renovar o lease com o progresso e entregar o resultado ou a
 * falha. Quem chama é a chave de dispositivo do dono do pedido (a guarda da
 * rota); aqui só vale o pedido dele.
 *
 * O pedido é a execução `transcription` do `agents.db` (#354); o job dela só prende o lease. Entregar o resultado fecha a
 * execução com o resultado cru e enfileira a formatação (`transcription-format`, que o worker roda, S17) na mesma
 * transação; entregar a falha, ou um resultado grande demais, a leva a `failed`, o documento diz o motivo e a Leitura
 * diária do dia do pedido volta para a fazer. A falha fecha a execução antes de o documento mudar (sem o lease, nada muda);
 * se a queda vem entre os dois, a próxima reserva vê o pedido que falhou sem aviso e o grava.
 */
export class TranscriptionWorkerUseCase {
  constructor(
    private readonly gate: Pick<DailyReadingGate, "place">,
    private readonly runs: TranscriptionRuns,
  ) {}

  /** O próximo pedido da pessoa que espera o serviço local, ou nada. */
  async reserve(actor: AuthenticatedUser): Promise<TranscriptionReservation | undefined> {
    // A reserva recupera o lease vencido: o pedido que gastou as reservas falha ali. O aviso dele (e o de uma falha que a
    // queda deixou sem aviso) entra no documento logo em seguida; o que ficar para trás é gravado na próxima reserva.
    const reserved = await this.runs.reserve(actor.userId);
    for (const failed of await this.runs.unnoticed(actor.userId)) {
      await this.notice(failed.requestId, failed.data, failed.code, actor);
    }
    if (!reserved) return undefined;
    return {
      requestId: reserved.requestId,
      url: reserved.url,
      leaseToken: reserved.leaseToken,
      leaseExpiresAt: reserved.leaseExpiresAt.toISOString(),
    };
  }

  async renew(input: TranscriptionLeaseInput, actor: AuthenticatedUser): Promise<TranscriptionLeaseResult> {
    const renewed = await this.runs.renew(actor.userId, {
      requestId: input.requestId,
      leaseToken: input.leaseToken,
      progress: { stage: input.stage, percent: input.percent },
    });
    if (!renewed) throw new TranscriptionLeaseLostError();
    return { leaseExpiresAt: renewed.leaseExpiresAt.toISOString() };
  }

  async deliver(input: TranscriptionDeliveryInput, actor: AuthenticatedUser): Promise<TranscriptionDeliveryResult> {
    const data = await this.runs.holding(actor.userId, input.requestId, input.leaseToken);
    if (!data) throw new TranscriptionLeaseLostError();

    if (input.outcome === "failed") return this.fail(input, data, input.code, actor);
    if (Buffer.byteLength(JSON.stringify(input.result)) > TRANSCRIPTION_DELIVERY_MAX_BYTES) {
      return this.fail(input, data, "too_large", actor);
    }

    // Uma queda entre a execução e o documento deixou o pedido sem lugar: o documento "na fila" entra agora, para a
    // formatação ter o que atualizar. Com o documento já na leitura, só a execução muda (a formatação o monta).
    let artifactId = data.artifactId;
    if (!artifactId) {
      const placed = await this.gate.place({
        actor,
        article: composeRequestArticle(data, TRANSCRIPTION_QUEUED_TEXT),
        day: data.day,
        createdByRunId: input.requestId,
      });
      artifactId = placed.artifactId;
    }
    await this.runs.accept(actor.userId, { requestId: input.requestId, leaseToken: input.leaseToken, result: input.result, artifactId });
    return { requestId: input.requestId, status: "running" };
  }

  /** O pedido falha (sem o lease, nada muda), o documento diz por quê e a leitura do dia do pedido volta para a fazer. */
  private async fail(
    input: { requestId: string; leaseToken: string },
    data: TranscriptionRequestData,
    code: TranscriptionFailureCode,
    actor: AuthenticatedUser,
  ): Promise<TranscriptionDeliveryResult> {
    await this.runs.reject(actor.userId, { requestId: input.requestId, leaseToken: input.leaseToken, code });
    await this.notice(input.requestId, data, code, actor);
    return { requestId: input.requestId, status: "failed", code };
  }

  /** O documento diz o motivo e a leitura volta para a fazer; depois o pedido guarda que o aviso foi gravado. */
  private async notice(requestId: string, data: TranscriptionRequestData, code: TranscriptionFailureCode, actor: AuthenticatedUser): Promise<void> {
    const placed = await this.gate.place({
      actor,
      article: composeRequestArticle(data, `Transcrição indisponível: ${FAILURE_TEXT[code]}`),
      day: data.day,
      ...(data.artifactId ? { artifactId: data.artifactId } : {}),
      createdByRunId: requestId,
    });
    // O documento apagado e recriado: o pedido passa a apontar para o novo.
    await this.runs.noticePlaced(actor.userId, requestId, { readingTaskId: placed.readingTaskId, artifactId: placed.artifactId });
  }
}
