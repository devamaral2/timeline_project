import { RunDeferredError, WorkerShutdownError } from "@repo/agents";
import type { AgentRunUpdateData } from "@repo/contracts/agent-runs";
import type { ComputerAnswer, ComputerClient } from "./computer-client";

/** O que a execucao conta do computador (`computer.state`). */
export type ComputerUpdate = AgentRunUpdateData<"computer.state">;

export interface ComputerTiming {
  /** De quanto em quanto tempo pergunta enquanto o computador liga. */
  pollMs: number;
  /** Quanto espera ligar (ou o auth responder) antes de seguir sem o computador. */
  startTimeoutMs: number;
  /** Sem vaga, quanto a execucao fica na fila antes de perguntar de novo. */
  deferMs: number;
  /** De quanto em quanto tempo renova o uso enquanto a execucao roda. */
  renewMs: number;
}

export const COMPUTER_TIMING: ComputerTiming = { pollMs: 1_000, startTimeoutMs: 150_000, deferMs: 5_000, renewMs: 30_000 };

/** O computador ligado e tomado por uma execucao. */
export interface ComputerUse {
  /** O endereco que o auth respondeu. */
  readonly url: string;
  /** Para de renovar e encerra o uso: o prazo de sono conta daqui. Idempotente; nunca lanca. */
  release(): Promise<void>;
  /** So para de renovar: a execucao foi interrompida e vai ser retomada. */
  stop(): void;
}

export interface AcquireComputerOptions {
  client: ComputerClient;
  userId: string;
  runId: string;
  signal: AbortSignal;
  /** Grava no log da execucao o que mudou. */
  record(update: ComputerUpdate): Promise<void>;
  /** O ultimo `computer.state` que esta execucao gravou, de antes de voltar a fila. */
  previous?: ComputerUpdate;
  timing?: Partial<ComputerTiming>;
}

const sleep = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    signal.addEventListener("abort", abort, { once: true });
  });

/**
 * O computador da pessoa para uma execucao (ADR 0064). Ligando, espera aqui; sem vaga, lanca `RunDeferredError` e a execucao volta
 * a fila, sem ocupar lugar no worker (o uso fica registrado, e e ele que guarda o lugar dela na fila de vagas). Devolve `undefined`
 * quando ele nao ligou a tempo: a execucao segue pela regra de box indisponivel. `"unmanaged"`: a instalacao nao tem computadores.
 */
export async function acquireComputer(options: AcquireComputerOptions): Promise<ComputerUse | "unmanaged" | undefined> {
  const { client, userId, runId, signal } = options;
  const timing = { ...COMPUTER_TIMING, ...options.timing };
  let recorded = options.previous;
  const record = async (update: ComputerUpdate) => {
    if (recorded?.state === update.state && recorded.awake === update.awake && recorded.max === update.max) return;
    recorded = update;
    await options.record(update);
  };
  const release = async () => {
    try {
      await client.release(userId, runId);
    } catch {
      // Sem resposta o uso vence sozinho.
    }
  };
  const giveUp = async () => {
    await record({ state: "start_failed" });
    await release();
    return undefined;
  };

  const deadline = Date.now() + timing.startTimeoutMs;
  // So o primeiro pedido tenta na hora o que nao ligou antes.
  let retry = true;
  try {
    for (;;) {
      signal.throwIfAborted();
      let answer: ComputerAnswer | undefined;
      try {
        answer = await client.use(userId, runId, { retry, signal });
        retry = false;
      } catch (error) {
        if (signal.aborted) throw signal.reason ?? error;
        if (Date.now() >= deadline) return giveUp();
      }
      if (answer?.state === "unmanaged") return "unmanaged";
      if (answer?.state === "start_failed") return giveUp();
      if (answer?.state === "running" && answer.address) {
        if (recorded && recorded.state !== "ready") await record({ state: "ready" });
        return hold(client, userId, runId, answer.address, timing.renewMs, release);
      }
      if (answer?.state === "waiting") {
        await record({ state: "waiting", ...(answer.awake === undefined ? {} : { awake: answer.awake }), ...(answer.max === undefined ? {} : { max: answer.max }) });
        throw new RunDeferredError(timing.deferMs);
      }
      if (answer) await record({ state: "waking" });
      if (Date.now() >= deadline) return giveUp();
      await sleep(timing.pollMs, signal);
    }
  } catch (error) {
    // Cancelada (ou recusada) no meio da espera: o uso acaba. Adiada ou interrompida, ele fica.
    if (!(error instanceof RunDeferredError) && !(signal.aborted && signal.reason instanceof WorkerShutdownError)) await release();
    throw error;
  }
}

function hold(client: ComputerClient, userId: string, runId: string, url: string, renewMs: number, release: () => Promise<void>): ComputerUse {
  const timer = setInterval(() => void client.use(userId, runId).catch(() => undefined), renewMs);
  timer.unref();
  let done = false;
  const stop = () => {
    done = true;
    clearInterval(timer);
  };
  return {
    url,
    stop,
    async release() {
      if (done) return;
      stop();
      await release();
    },
  };
}
