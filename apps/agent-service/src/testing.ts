import type { AddressInfo } from "node:net";
import type { AgentCapability, AnyAgentTool } from "@repo/agents/runtime";
import { createFauxModel } from "@repo/agents/runtime/testing";
import {
  encodeMessage,
  parseServiceMessage,
  type ServiceMessage,
  type StartMessage,
  type WorkerMessage,
} from "@repo/agents/service-protocol";
import { WebSocket } from "ws";
import { createAgentService, type AgentService, type AgentServiceOptions } from "./server";

/** SO PARA TESTES: o servico de verdade, com o provedor roteirizado do pi no lugar do catalogo de modelos. */
export const TOKEN = "t".repeat(32);

export interface RunningService {
  service: AgentService;
  url: string;
  faux: Awaited<ReturnType<typeof createFauxModel>>;
  /** As capabilities de teste que o `start` pode ativar pelo nome. */
  capabilities: AgentCapability[];
  close(): Promise<void>;
}

export async function startTestService(options: Partial<AgentServiceOptions> = {}): Promise<RunningService> {
  const faux = await createFauxModel();
  const capabilities: AgentCapability[] = [];
  const service = createAgentService({
    token: TOKEN,
    resolveModel: async (choice) => ({ model: faux.model, streamFn: faux.streamFn, effort: choice.effort }),
    extraCapabilities: () => capabilities,
    ...options,
  });
  const port = await service.listen();
  return { service, url: `http://127.0.0.1:${port}`, faux, capabilities, close: () => service.close() };
}

export function tool(name: string, execute: AnyAgentTool["execute"], extra: Partial<AnyAgentTool> = {}): AnyAgentTool {
  return {
    name,
    label: name,
    description: name,
    parameters: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
    execute,
    ...extra,
  };
}

export const text = (value: string) => ({ content: [{ type: "text" as const, text: value }], details: null });

export const startOf = (overrides: Partial<StartMessage> = {}): Extract<WorkerMessage, { type: "start" }> => ({
  type: "start",
  runId: "run-1",
  userId: "u1",
  model: { provider: "faux", model: "faux", effort: "medium" },
  messages: [],
  prompt: "oi",
  capabilities: [],
  ...overrides,
});

/** Um cliente cru do protocolo: o que o worker faz, escrito a mao para o teste decidir quando responder. */
export class RawClient {
  readonly received: ServiceMessage[] = [];
  closed = false;
  private readonly waiting: (() => void)[] = [];

  private constructor(readonly socket: WebSocket) {
    socket.on("message", (data) => {
      const message = parseServiceMessage(data.toString());
      if (message) this.received.push(message);
      for (const wake of this.waiting.splice(0)) wake();
    });
    socket.on("close", () => {
      this.closed = true;
      for (const wake of this.waiting.splice(0)) wake();
    });
  }

  static async connect(url: string, token = TOKEN): Promise<RawClient> {
    const socket = new WebSocket(`${url.replace(/^http/, "ws")}/v1/runs`, { headers: { authorization: `Bearer ${token}` } });
    await new Promise<void>((resolve, reject) => {
      socket.once("open", () => resolve());
      socket.once("error", reject);
      socket.once("unexpected-response", (_request, response) => reject(new Error(`HTTP ${response.statusCode}`)));
    });
    return new RawClient(socket);
  }

  send(message: WorkerMessage): void {
    this.socket.send(encodeMessage(message));
  }

  /** Espera a primeira mensagem (ainda nao consumida por `until`) que satisfaz o teste. */
  async until<T extends ServiceMessage>(predicate: (message: ServiceMessage) => message is T, timeoutMs = 5000): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const found = this.received.find(predicate);
      if (found) return found;
      if (this.closed) throw new Error(`socket closed; received: ${this.received.map((message) => message.type).join(",")}`);
      if (Date.now() > deadline) throw new Error(`timed out; received: ${this.received.map((message) => message.type).join(",")}`);
      await new Promise<void>((resolve) => {
        this.waiting.push(resolve);
        setTimeout(resolve, 50);
      });
    }
  }

  untilEnd(): Promise<Extract<ServiceMessage, { type: "end" }>> {
    return this.until((message): message is Extract<ServiceMessage, { type: "end" }> => message.type === "end");
  }

  /** A mensagem do assistente que o servico mandou ao worker (a primeira ainda nao consumida nao importa: o teste so tem uma). */
  untilAssistant(): Promise<Extract<ServiceMessage, { type: "message" }>> {
    return this.until(
      (message): message is Extract<ServiceMessage, { type: "message" }> =>
        message.type === "message" && message.message.role === "assistant",
    );
  }

  of<T extends ServiceMessage["type"]>(type: T): Extract<ServiceMessage, { type: T }>[] {
    return this.received.filter((message): message is Extract<ServiceMessage, { type: T }> => message.type === type);
  }

  close(): void {
    this.socket.close();
  }
}

export const portOf = (service: AgentService): number => (service.server.address() as AddressInfo).port;
