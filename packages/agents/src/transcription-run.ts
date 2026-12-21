import type { AgentsStore } from "./agents-store";
import type { AgentRun } from "./records";
import type { UsageReservation } from "./usage-repository";

/**
 * A execucao do pedido de transcricao de um video do YouTube (spec #39, ADR 0029, #354). Quem a abre e a API (a rota e a
 * extensao) e o worker (o chat); o servico local a reserva por HTTP, e quem a fecha e a entrega. O que as duas pontas
 * dividem mora aqui: o tipo, as fases, a chave de idempotencia e a regra de "o pedido ainda esta aberto".
 */

/** O tipo da execucao do pedido (`agent_runs.kind`); nenhum handler do worker o pega, o job dele e reservado por HTTP. */
export const TRANSCRIPTION_RUN_KIND = "transcription";

/** Os tipos cujo job quem o reserva por HTTP conduz: o worker nao os pega nem recupera o lease deles. */
export const EXTERNALLY_CLAIMED_KINDS: readonly string[] = [TRANSCRIPTION_RUN_KIND];

/** O tipo da execucao que formata o resultado entregue (`apps/worker`, S17). */
export const TRANSCRIPTION_FORMAT_RUN_KIND = "transcription-format";

/** A execucao nasce nesta fase e o servico local nao a reserva: o documento "Transcricao na fila" ainda vai ser gravado (D11). */
export const TRANSCRIPTION_PLACING_PHASE = "placing";

/** O documento esta na leitura do dia e o pedido espera o servico local (queued) ou o tem reservado (running). */
export const TRANSCRIPTION_AWAITING_PHASE = "awaiting_transcription";

/** O resultado cru foi entregue e a formatacao e o proximo passo. */
export const TRANSCRIPTION_DELIVERED_PHASE = "delivered";

/** Quantas vezes o pedido pode ser reservado antes de falhar. */
export const TRANSCRIPTION_MAX_ATTEMPTS = 5;

/** Teto da repeticao do mesmo video no mesmo dia; so impede um laco sem fim. */
const KEY_SEQUENCE_MAX = 1000;

const isOpen = (run: Pick<AgentRun, "status">) => run.status === "queued" || run.status === "running";

/** O pedido espera o servico local (execucao aberta) ou a formatacao (entregue, com a execucao de formatacao aberta). */
export async function isTranscriptionPending(store: AgentsStore, userId: string, run: AgentRun): Promise<boolean> {
  if (isOpen(run)) return true;
  if (run.status !== "succeeded") return false;
  const format = await store.runs.findByExternalKey(userId, TRANSCRIPTION_FORMAT_RUN_KIND, run.id);
  return format !== undefined && isOpen(format);
}

/** A mensagem de conversa que e so o link deste video: ela e o pedido de transcricao, nao um pedido a mais. */
async function isOnlyTheLink(store: AgentsStore, userId: string, runId: string, videoId: string): Promise<boolean> {
  const run = await store.runs.get(runId, userId);
  if (run?.kind !== "chat-turn") return false;
  const text = (run.payload as { text?: unknown } | null)?.text;
  const link = typeof text === "string" ? text.trim() : "";
  return /^\S*(youtube\.com|youtu\.be)\/\S*$/i.test(link) && link.includes(videoId);
}

/** O pedido de transcricao que vai nascer. */
export interface TranscriptionToOpen {
  url: string;
  videoId: string;
  day: string;
  /** Quem paga (spec #436): a vaga gratis e tomada com a execucao, e a que ja existe nao gasta outra. */
  usage?: UsageReservation;
  /** A execucao que pediu, quando foi um agente. */
  originRunId?: string | undefined;
}

/**
 * A execucao do video no dia: a que ainda espera (a mesma, `created: false`) ou a nova. A identidade e `dia:video:n`: o
 * mesmo video no mesmo dia, depois de terminado, e o `n` seguinte. Nasce em `placing`, com o job que ninguem reserva
 * ate `markTranscriptionPlaced`.
 */
export async function openTranscriptionRun(store: AgentsStore, userId: string, input: TranscriptionToOpen): Promise<{ run: AgentRun; created: boolean }> {
  const { usage, originRunId } = input;
  const covers = originRunId !== undefined && (await isOnlyTheLink(store, userId, originRunId, input.videoId)) ? originRunId : undefined;
  for (let sequence = 1; sequence <= KEY_SEQUENCE_MAX; sequence++) {
    const externalKey = `${input.day}:${input.videoId}:${sequence}`;
    const existing = await store.runs.findByExternalKey(userId, TRANSCRIPTION_RUN_KIND, externalKey);
    if (!existing) {
      const enqueued = await store.enqueueRun({
        userId,
        kind: TRANSCRIPTION_RUN_KIND,
        externalKey,
        phase: TRANSCRIPTION_PLACING_PHASE,
        payload: { url: input.url },
        meta: { day: input.day, videoId: input.videoId },
        maxAttempts: TRANSCRIPTION_MAX_ATTEMPTS,
        // O servico local reserva por HTTP e o lease vencido e o unico sinal de que ele sumiu: o pedido continua valendo so
        // `TRANSCRIPTION_MAX_ATTEMPTS` reservas, contando as que o lease devolveu (a ultima delas falha o pedido).
        maxInterruptions: TRANSCRIPTION_MAX_ATTEMPTS - 1,
        ...(usage ? { usage } : {}),
        ...(covers !== undefined ? { usageCovers: covers } : {}),
      });
      return { run: enqueued.run, created: enqueued.created };
    }
    if (await isTranscriptionPending(store, userId, existing)) return { run: existing, created: false };
  }
  throw new Error("Too many transcription requests for the same video and day");
}

/** O documento do pedido esta gravado: a execucao guarda onde e passa a esperar o servico local. */
export async function markTranscriptionPlaced(
  store: AgentsStore,
  userId: string,
  runId: string,
  place: { readingTaskId: string; artifactId: string },
): Promise<void> {
  await store.runs.update(runId, { phase: TRANSCRIPTION_AWAITING_PHASE, meta: { ...place } }, { userId });
}
