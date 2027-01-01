/**
 * O modelo do computador da pessoa para uma execucao (ADR 0107): o pi roda aqui, com as ferramentas e as skills de sempre, e cada
 * chamada ao modelo vira um pedido na fila do `agents.db`, que o app Candeia pega pela API e cuja resposta volta em pedacos.
 */
import { RunFailedError, type ResolvedModel, resolveMachineModel } from "@repo/agents";
import type { SqliteMachineGenerationRepository } from "@repo/agents/store";
import {
  LOCAL_MODEL_CONTEXT_TOKENS, LOCAL_MODEL_MAX_TOKENS, MACHINE_FAILED_CODE, MACHINE_GENERATION_CLAIM_SECONDS, MACHINE_GENERATION_FAILURE_TEXTS,
  MACHINE_GENERATION_LOST_SECONDS, type MachineGenerationFailure, MACHINE_OFFLINE_CODE, machineProviderId,
} from "@repo/contracts";
import type { RunKeys } from "../run-keys/run-keys";

export type MachineGenerations = Pick<SqliteMachineGenerationRepository, "create" | "progress" | "reading" | "remove">;

/** De quanto em quanto tempo o worker le o que chegou. */
const READ_EVERY_MS = 100;
/** De quanto em quanto tempo ele diz que segue esperando, bem abaixo de `GENERATION_READER_LOST_MS`. */
const SAY_READING_EVERY_MS = 3_000;

export interface MachineModelInput {
  generations: MachineGenerations;
  keys: Pick<RunKeys, "userId" | "lost">;
  machineId: string;
  machineName: string;
  model: { id: string; name: string };
  /** So dos testes. */
  timing?: { readEveryMs?: number; sayReadingEveryMs?: number; claimMs?: number; lostMs?: number };
}

export function createMachineModel(input: MachineModelInput): Promise<ResolvedModel> {
  return resolveMachineModel({
    provider: machineProviderId(input.machineId),
    providerName: input.machineName,
    model: input.model,
    contextWindow: LOCAL_MODEL_CONTEXT_TOKENS,
    maxTokens: LOCAL_MODEL_MAX_TOKENS,
    fetch: machineFetch(input),
  });
}

const pause = (ms: number, signal: AbortSignal | null | undefined): Promise<void> =>
  new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal?.addEventListener("abort", finish, { once: true });
  });

/**
 * Um `fetch` que leva o corpo do pedido ao `llama-server` do computador e devolve a resposta dele como ela veio. O endereco e os
 * cabecalhos nao saem daqui. Parar de ler (o cancelamento, ou o fim) apaga a linha, e e assim que o app sabe que deve parar.
 */
export function machineFetch({ generations, keys, machineId, machineName, model, timing = {} }: MachineModelInput): typeof globalThis.fetch {
  const readEveryMs = timing.readEveryMs ?? READ_EVERY_MS;
  const sayReadingEveryMs = timing.sayReadingEveryMs ?? SAY_READING_EVERY_MS;
  const claimMs = timing.claimMs ?? MACHINE_GENERATION_CLAIM_SECONDS * 1000;
  const lostMs = timing.lostMs ?? MACHINE_GENERATION_LOST_SECONDS * 1000;

  const offline = () =>
    keys.lost(new RunFailedError(`${MACHINE_OFFLINE_CODE}: O computador ${machineName} não respondeu. Abra o Candeia nele e tente de novo, ou escolha outro modelo.`, false));
  const gone = () =>
    keys.lost(new RunFailedError(`${MACHINE_FAILED_CODE}: O computador ${machineName} parou de responder no meio. Veja se o Candeia está aberto nele e tente de novo.`, false));
  const failed = (failure: string | null) =>
    keys.lost(new RunFailedError(`${MACHINE_FAILED_CODE}: ${MACHINE_GENERATION_FAILURE_TEXTS[failure as MachineGenerationFailure] ?? MACHINE_GENERATION_FAILURE_TEXTS.process}`, false));

  return async (_address, init) => {
    if (typeof init?.body !== "string") throw new Error("The request to the computer has no JSON body");
    const signal = init.signal;
    signal?.throwIfAborted();
    const id = await generations.create({ userId: keys.userId, machineId, modelId: model.id, request: JSON.parse(init.body) });
    const askedAt = Date.now();
    let saidReadingAt = askedAt;
    let seq = -1;

    /** O que ha de novo; espera ate haver texto, o fim ou (`untilStatus`) o computador responder. */
    const next = async (untilStatus: boolean) => {
      for (;;) {
        signal?.throwIfAborted();
        if (Date.now() - saidReadingAt >= sayReadingEveryMs) {
          saidReadingAt = Date.now();
          await generations.reading(id);
        }
        const progress = await generations.progress(id, seq);
        if (!progress) throw gone();
        seq = progress.chunks.at(-1)?.seq ?? seq;
        const text = progress.chunks.map((chunk) => chunk.text).join("");
        if (progress.state === "failed") throw failed(progress.failure);
        if (text !== "" || progress.state === "done" || (untilStatus && progress.status !== null)) return { text, done: progress.state === "done", status: progress.status };
        if (progress.seenAt === null ? Date.now() - askedAt > claimMs : Date.now() - progress.seenAt.getTime() > lostMs) {
          throw progress.seenAt === null ? offline() : gone();
        }
        await pause(readEveryMs, signal);
      }
    };

    // O cancelamento entre duas leituras tambem tira a linha, e o app para o modelo.
    const drop = () => {
      signal?.removeEventListener("abort", drop);
      return generations.remove(id).catch(() => undefined);
    };
    signal?.addEventListener("abort", drop, { once: true });

    const first = await next(true).catch(async (error: unknown) => {
      await drop();
      throw error;
    });
    const encoder = new TextEncoder();
    let pending: typeof first | undefined = first;
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          let part = pending ?? (await next(false));
          pending = undefined;
          // O status pode ter chegado antes do primeiro texto.
          if (part.text === "" && !part.done) part = await next(false);
          if (part.text !== "") controller.enqueue(encoder.encode(part.text));
          if (!part.done) return;
          await drop();
          controller.close();
        } catch (error) {
          await drop();
          controller.error(error);
        }
      },
      cancel: async () => {
        await drop();
      },
    });
    const status = first.status ?? 502;
    return new Response(body, { status, headers: { "content-type": status === 200 ? "text/event-stream" : "application/json" } });
  };
}
