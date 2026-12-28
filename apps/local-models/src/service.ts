import type { MachineOrder } from "@repo/contracts";
import { ChatStore } from "./chat-store";
import { Engine } from "./engine";
import { type Folders, readJson, sleep, writePrivate } from "./files";
import { Gateway, GatewayError } from "./gateway";
import { ModelLibrary, type ModelLibraryOptions } from "./library";
import { LlamaServer } from "./llama-server";
import { type Memory, measureMemory, withDevices } from "./memory";
import { TurnRunner } from "./turns";

export interface Config {
  gateway: string;
  key: string;
  machineId: string;
  name: string;
}

interface State {
  handledRequestId: number;
}

export interface ServiceOptions extends Pick<ModelLibraryOptions, "download" | "urlOf"> {
  version: string;
  signal: AbortSignal;
  /** Tambem e o tempo que um pedido feito na tela espera: por isso e menor que o do contrato (`MACHINE_HEARTBEAT_SECONDS`). */
  heartbeatMs?: number;
  /** Quanto se junta de mudanca antes de um relato fora de hora: a que a pessoa espera ver e a do progresso de um download. */
  soonMs?: number;
  progressMs?: number;
  retryMs?: number;
  /** Por quanto tempo o servidor precisa recusar a chave para o programa desistir dela. */
  refusedMs?: number;
  /** Os testes trocam o motor por um servidor falso. */
  engine?: Pick<Engine, "program">;
}

/** O servidor nao aceita mais a chave: a pessoa removeu o computador ou o ligou de novo. */
export class UnpairedError extends Error {}

const DEVICES_MS = 10 * 60_000;

/** O programa ligado: relata o computador, cumpre os pedidos, espera as ordens e responde. Termina quando `signal` diz ou a chave cai. */
export async function serve(folders: Folders, config: Config, options: ServiceOptions): Promise<void> {
  const { soonMs = 1000, progressMs = 5000, heartbeatMs = 20_000, retryMs = 5000, refusedMs = 5 * 60_000 } = options;
  const ended = new AbortController();
  const signal = AbortSignal.any([options.signal, ended.signal]);
  const gateway = new Gateway(config.gateway, config.key, config.machineId);
  const engine = options.engine ?? new Engine(folders.engine);
  let installed = false;
  const program = async (): Promise<string> => {
    const path = await engine.program();
    if (!installed) reportBy(soonMs); // agora da para medir a placa de video
    installed = true;
    return path;
  };
  const server = new LlamaServer(program);
  let handledRequestId = (await readJson<State>(folders.state))?.handledRequestId ?? 0;

  let memory: Memory = await measureMemory();
  let devices = "";
  let devicesAt = 0;
  const lookAtMemory = async () => {
    // Com um modelo na placa, a memoria livre dela e so a que sobrou: fica valendo a ultima medida sem ele.
    if (installed && !server.holding && Date.now() - devicesAt > DEVICES_MS) {
      devicesAt = Date.now();
      devices = await server.devices().catch(() => devices);
    }
    memory = withDevices(await measureMemory(), devices);
  };

  // Um relato por vez; o que muda durante um deles vai no seguinte.
  let wake = () => {};
  let dueAt = 0;
  const reportBy = (ms: number) => {
    const at = Date.now() + ms;
    if (at >= dueAt) return;
    dueAt = at;
    wake();
  };
  const library = new ModelLibrary({
    folder: folders.models, memory: () => memory, prepareEngine: program, busy: () => server.busy, unload: (file) => server.unload(file),
    changed: (important) => reportBy(important ? soonMs : progressMs), download: options.download, urlOf: options.urlOf,
  });
  const turns = new TurnRunner({ gateway, machineId: config.machineId, server, chats: new ChatStore(folders.chats), model: (id) => library.ready(id), retryMs });

  // Uma recusa pode ser o servidor reiniciando; so a que dura e a chave que nao vale mais.
  let refusedSince: number | null = null;
  const watch = async <T>(work: Promise<T>): Promise<T> => {
    try {
      const result = await work;
      refusedSince = null;
      return result;
    } catch (error) {
      if (error instanceof GatewayError && error.status === 401) {
        refusedSince ??= Date.now();
        if (Date.now() - refusedSince >= refusedMs) ended.abort(new UnpairedError("a chave deste computador não vale mais"));
      }
      throw error;
    }
  };

  // O servidor so conhece um computador novo depois do primeiro relato: antes dele nao ha ordem a esperar.
  const known = Promise.withResolvers<void>();
  signal.addEventListener("abort", () => known.resolve(), { once: true });

  const reportForever = async () => {
    let wait = retryMs;
    while (!signal.aborted) {
      dueAt = Date.now() + heartbeatMs;
      try {
        await lookAtMemory();
        const { requests } = await watch(gateway.report({ name: config.name, os: "linux", appVersion: options.version, programs: [], models: library.report(), handledRequestId }));
        known.resolve();
        wait = retryMs;
        for (const request of requests) {
          if (request.id <= handledRequestId) continue;
          await library.fulfil(request);
          handledRequestId = request.id;
          await writePrivate(folders.state, { handledRequestId } satisfies State);
        }
      } catch (error) {
        console.error(`O relato não chegou: ${(error as Error).message}`);
        dueAt = Date.now() + wait;
        wait = Math.min(wait * 2, 60_000);
      }
      while (!signal.aborted && Date.now() < dueAt) {
        const woken = new AbortController();
        wake = () => woken.abort();
        await sleep(dueAt - Date.now(), AbortSignal.any([signal, woken.signal]));
      }
    }
  };

  const obey = (order: MachineOrder) => {
    if (order.kind === "stop") return turns.stop(order.turnId);
    turns.start(order).catch((error: Error) => console.error(`Um turno parou: ${error.message}`));
  };
  const listenForever = async () => {
    const seen = new Set<number>();
    let wait = retryMs;
    await known.promise;
    while (!signal.aborted) {
      try {
        for (const order of await watch(gateway.orders(signal))) {
          if (seen.has(order.id) || !(await watch(gateway.accept(order.id))).accepted) continue;
          seen.add(order.id);
          obey(order);
        }
        wait = retryMs;
        await sleep(250, signal);
      } catch (error) {
        if (signal.aborted) break;
        console.error(`As ordens não chegaram: ${(error as Error).message}`);
        await sleep(wait, signal);
        wait = Math.min(wait * 2, 60_000);
      }
    }
  };

  await library.load();
  await turns.recover();
  program().catch((error: Error) => console.error(`O llama-server não foi instalado: ${error.message}`));
  try {
    await Promise.all([reportForever(), listenForever()]);
  } finally {
    await library.close();
    await server.stop();
  }
  if (ended.signal.aborted) throw ended.signal.reason;
}
