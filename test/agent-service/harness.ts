import { AgentWorker, type JobContext, type AssistantMessage } from "@repo/agents";
import { AgentsStore } from "@repo/agents/store";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "@repo/agents/testing";
import { parseServiceMessage, parseWorkerMessage, type ServiceMessage, type WorkerMessage } from "@repo/agents/service-protocol";
import { WebSocket } from "ws";
import { startTestService, TOKEN, type RunningService } from "../../apps/agent-service/src/testing";
import {
  type AgentServiceConfig,
  type RemoteAgentRunOptions,
  type RemoteAgentSetup,
  runRemoteAgent,
} from "../../apps/worker/src/agents/agent-service/remote-agent-runner";

export { text, tool } from "../../apps/agent-service/src/testing";

export const LEASE_MS = 1000;

/**
 * O worker (`runRemoteAgent`) e o servico do agente de verdade no mesmo processo, ligados por um WebSocket de loopback, sobre
 * um `agents.db` temporario e o provedor roteirizado do pi: o que `run-agent.integration.test.ts` faz com o laco dentro do
 * worker, aqui passa pelo protocolo.
 */
export interface Harness {
  store: AgentsStore;
  temp: TempAgentsDatabase;
  service: RunningService;
  clock: { now: number };
  /** Enfileira uma execucao e pega o job, como o worker faz. */
  startRun(kind?: string): Promise<{ run: { id: string }; fence: { jobId: string; fencingToken: number } }>;
  /** Pega o job de novo depois de o lease vencer: o worker que assume a execucao. */
  takeOver(kind?: string): Promise<{ fence: { jobId: string; fencingToken: number } }>;
  /** Roda a execucao pelo servico, com o que o `runAgent` receberia. */
  remote(options: Partial<RemoteAgentSetup> & Pick<RemoteAgentRunOptions, "runId"> & Partial<RemoteAgentRunOptions>, config?: Partial<AgentServiceConfig>): Promise<Awaited<ReturnType<typeof runRemoteAgent>>>;
  /** O handler que o `AgentWorker` roda: a execucao pelo servico, com a conexao que `socket(attempt)` devolve. */
  handler(options?: {
    socket?: (attempt: number) => typeof WebSocket | undefined;
    setup?: Partial<RemoteAgentSetup>;
  }): (context: JobContext) => Promise<unknown>;
  close(): Promise<void>;
}

export async function openHarness(
  serviceOptions: Parameters<typeof startTestService>[0] = {},
  /** O que o worker sabe do servico alem da URL e do Bearer (o segredo dos tokens por execucao, p.ex.). */
  workerConfig: Partial<AgentServiceConfig> = {},
): Promise<Harness> {
  const clock = { now: Date.UTC(2026, 11, 11, 12, 0, 0) };
  const temp = openTempAgentsDatabase();
  const store = new AgentsStore(temp.database, { now: () => new Date(clock.now), leaseMs: LEASE_MS, retryDelayMs: () => 0 });
  const service = await startTestService(serviceOptions);
  const config = (extra: Partial<AgentServiceConfig> = {}): AgentServiceConfig => ({ url: service.url, token: TOKEN, ...workerConfig, ...extra });
  const base = { userId: "u1", model: { provider: "faux", model: "faux", effort: "medium" as const }, prompt: "oi", capabilities: ["teste"] };

  const harness: Harness = {
    store,
    temp,
    service,
    clock,
    async startRun(kind = "agent") {
      const { run } = await store.enqueueRun({ userId: "u1", kind, payload: { prompt: "oi" } });
      const [job] = await store.jobs.claim([kind], 1);
      if (!job) throw new Error("no job");
      return { run, fence: { jobId: job.id, fencingToken: job.fencingToken } };
    },
    async takeOver(kind = "agent") {
      clock.now += LEASE_MS + 1;
      await store.jobs.recover();
      const [job] = await store.jobs.claim([kind], 1);
      if (!job) throw new Error("no job to take over");
      return { fence: { jobId: job.id, fencingToken: job.fencingToken } };
    },
    remote: (options, extra) => runRemoteAgent(config(extra), { store, ...base, ...options } as RemoteAgentRunOptions),
    handler: (options = {}) => {
      let attempt = 0;
      return async (context) => {
        attempt += 1;
        const WebSocketImpl = options.socket?.(attempt);
        return runRemoteAgent(config({ WebSocketImpl }), {
          store: context.store,
          runId: context.run.id,
          fence: context.fence,
          signal: context.signal,
          ...base,
          ...options.setup,
        });
      };
    },
    async close() {
      await service.close();
      temp.cleanup();
    },
  };
  return harness;
}

/** Roda o laco do worker ate a execucao chegar a um estado final (cada falha com nova tentativa volta a fila). */
export async function runUntilSettled(store: AgentsStore, handler: (context: JobContext) => Promise<unknown>, runId: string, kind = "agent") {
  const worker = new AgentWorker({ store, handlers: { [kind]: handler }, heartbeatMs: 0 });
  for (let round = 0; round < 6; round += 1) {
    await worker.tick();
    await worker.idle();
    const run = await store.runs.get(runId);
    if (run && ["succeeded", "failed", "cancelled"].includes(run.status)) return run;
  }
  throw new Error("a execucao nao terminou");
}

export interface SocketChaos {
  /** Derruba a conexao no lugar de entregar a mensagem do servico ao worker (o worker nao a le nem a grava). */
  dropIncoming?: (message: ServiceMessage) => boolean;
  /** Derruba a conexao logo depois de o worker mandar esta mensagem. */
  dropAfterSending?: (message: WorkerMessage) => boolean;
  /** O worker "manda", mas a mensagem nunca sai. */
  swallowOutgoing?: (message: WorkerMessage) => boolean;
}

/** Um WebSocket que cai (ou perde uma mensagem) nos pontos escolhidos: o socket que fecha sem `end`. */
export function chaosSocket(chaos: SocketChaos): typeof WebSocket {
  // biome-ignore lint/suspicious/noExplicitAny: a assinatura de `send` e `emit` tem sobrecargas; o que importa aqui e repassar.
  const Chaos = class extends WebSocket {
    // biome-ignore lint/suspicious/noExplicitAny: ver acima.
    override emit(event: string | symbol, ...args: any[]): boolean {
      if (event === "message" && chaos.dropIncoming) {
        const message = parseServiceMessage(String(args[0]));
        if (message && chaos.dropIncoming(message)) {
          this.terminate();
          return false;
        }
      }
      return super.emit(event, ...args);
    }
    // biome-ignore lint/suspicious/noExplicitAny: ver acima.
    override send(data: any, ...rest: any[]): void {
      const message = parseWorkerMessage(String(data));
      if (message && chaos.swallowOutgoing?.(message)) return;
      // biome-ignore lint/suspicious/noExplicitAny: ver acima.
      (super.send as any)(data, ...rest);
      if (message && chaos.dropAfterSending?.(message)) this.terminate();
    }
  };
  return Chaos as unknown as typeof WebSocket;
}

export const isAssistant = (message: ServiceMessage): boolean =>
  message.type === "message" && (message.message as { role: string }).role === "assistant";
export type { AssistantMessage };

export async function waitFor(condition: () => boolean, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("waitFor: timed out");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

export interface Deferred<T = void> {
  promise: Promise<T>;
  resolve(value: T): void;
}
export function deferred<T = void>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
