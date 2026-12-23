import { AgentWorker } from "@repo/agents";
import { AgentsStore } from "@repo/agents/store";
import { createFauxModel, openTempAgentsDatabase, type TempAgentsDatabase } from "@repo/agents/testing";
import { AgentWorkspace } from "@repo/domain";
import { SqliteArtifactRepository, SqliteCustomTypeRepository, SqliteEntityBatchWriter, SqliteProjectQuery, SqliteTaskCardQuery, SqliteTaskRepository } from "@repo/domain/persistence";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { createChatTurnHandler, type ChatTurnHandlerOptions } from "../../apps/worker/src/agents/chat-turn/chat-turn";
import { enqueueRoleTurn, roleTurnOptions, type RoleTurnOptions } from "../../apps/worker/src/agents/general-agent/testing";
import type { RunTokenIssuer } from "../../apps/worker/src/agents/run-token/run-token-issuer";

export { createFauxModel };

export const LEASE_MS = 1000;
export const text = (value: string) => ({ content: [{ type: "text" as const, text: value }] });

/**
 * O agente com papel no worker (`AgentWorker` + handler do `chat-turn`) sobre um `agents.db` e um `app.db` temporarios, com um
 * relogio que o teste move: o worker A que some no meio de uma ferramenta e o worker B que assume depois de o lease vencer
 * (o que `run-agent.integration.test.ts` faz com o laco, aqui com o handler inteiro e o agente com papel).
 */
export interface RoleHarness {
  app: SqliteTestContext;
  store: AgentsStore;
  temp: TempAgentsDatabase;
  clock: { now: number };
  /** O handler do `chat-turn` com o modelo roteirizado, a roteadora de mentira e o ambiente do agente geral dado. */
  options(model: Awaited<ReturnType<typeof createFauxModel>>, options?: RoleTurnOptions): Partial<ChatTurnHandlerOptions>;
  /** Enfileira o turno de uma conversa (ou a execucao sem conversa) e devolve o id da execucao. */
  enqueue(options?: Parameters<typeof enqueueRoleTurn>[1]): Promise<string>;
  /** Um worker novo com o handler dado; `tick` pega o job e o handler segue em segundo plano. */
  worker(options: Partial<ChatTurnHandlerOptions>): AgentWorker;
  /** Move o relogio para depois do lease e devolve o job a fila: o worker que assume a execucao. */
  expireLease(): Promise<void>;
  /** O log da execucao sem o ciclo dela (`run.*`, `job.*`). */
  log(runId: string): Promise<{ type: string; payload: unknown }[]>;
  /** Roda o worker ate a execucao chegar a um estado final (cada falha com nova tentativa volta a fila). */
  settle(runId: string, options: Partial<ChatTurnHandlerOptions>): Promise<NonNullable<Awaited<ReturnType<AgentsStore["runs"]["get"]>>>>;
  close(): Promise<void>;
}

/** `customTypes` liga os tipos da pessoa (ADR 0074): as ferramentas deles crescem o prompt, e so quem as confere as liga. */
export async function openRoleHarness({ customTypes = false }: { customTypes?: boolean } = {}): Promise<RoleHarness> {
  const app = await createSqliteTestContext();
  const workspace = new AgentWorkspace({
    tasks: new SqliteTaskRepository(app.db),
    artifacts: new SqliteArtifactRepository(app.db),
    taskCards: new SqliteTaskCardQuery(app.db),
    projects: new SqliteProjectQuery(app.db),
    batchWriter: new SqliteEntityBatchWriter(app.db),
    ...(customTypes ? { customTypes: new SqliteCustomTypeRepository(app.db) } : {}),
  });
  const clock = { now: Date.UTC(2026, 11, 11, 12, 0, 0) };
  const temp = openTempAgentsDatabase();
  const store = new AgentsStore(temp.database, { now: () => new Date(clock.now), leaseMs: LEASE_MS, retryDelayMs: () => 0, cancelPollMs: 20 });
  const workers: AgentWorker[] = [];
  const harness: RoleHarness = {
    app,
    store,
    temp,
    clock,
    options: roleTurnOptions,
    enqueue: (options) => enqueueRoleTurn(store, options),
    worker(options) {
      const handler = createChatTurnHandler({ workspace, appDatabase: app.database, ...options });
      const worker = new AgentWorker({ store, handlers: { "chat-turn": handler }, heartbeatMs: 0 });
      workers.push(worker);
      return worker;
    },
    async expireLease() {
      clock.now += LEASE_MS + 1;
      await store.jobs.recover();
    },
    async log(runId) {
      return (await store.log.read(runId, { afterSeq: 0, limit: 1000 })).filter((entry) => !entry.type.startsWith("run.") && !entry.type.startsWith("job."));
    },
    async settle(runId, options) {
      for (let round = 0; round < 6; round += 1) {
        const worker = harness.worker(options);
        await worker.tick();
        await worker.idle();
        const run = await store.runs.get(runId);
        if (run && ["succeeded", "failed", "cancelled", "awaiting_user"].includes(run.status)) return run;
      }
      throw new Error("a execucao nao terminou");
    },
    async close() {
      for (const worker of workers) await worker.shutdown();
      temp.cleanup();
      await app.stop();
    },
  };
  return harness;
}

/** Um emissor de mentira para os testes com um MCP do app de mentira, que nao confere o token. */
export const fakeIssuer = (): RunTokenIssuer => ({
  lease: () => {
    const refused = new AbortController();
    return { token: async () => "token-da-execucao", refused: refused.signal, close: () => {} };
  },
});

export interface Deferred {
  promise: Promise<void>;
  resolve(): void;
}
export function deferred(): Deferred {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

export async function waitFor(condition: () => boolean, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("waitFor: timed out");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

export interface HoldingProxy {
  url: string;
  /** Quantas respostas `tools/call` de `tool` chegaram do servidor de verdade e ficaram retidas. */
  held(): number;
  /** Solta as respostas retidas. */
  release(): void;
  close(): Promise<void>;
}

/**
 * Um proxy HTTP na frente do MCP: uma chamada de `tool` (a primeira, ou a seguinte as `skip` primeiras) chega ao servidor de
 * verdade (o efeito acontece) e a resposta fica retida ate o teste soltar. E o processo que cai depois de a ferramenta agir e antes de gravar o resultado: o worker A
 * que "some" no meio da chamada.
 */
export async function startHoldingProxy(upstreamUrl: string, tool: string, options: { skip?: number } = {}): Promise<HoldingProxy> {
  const release = deferred();
  let held = 0;
  let calls = 0;
  const server: Server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      void (async () => {
        const body = Buffer.concat(chunks);
        const headers: Record<string, string> = {};
        for (const [name, value] of Object.entries(request.headers)) {
          if (typeof value === "string" && !["host", "content-length", "connection"].includes(name)) headers[name] = value;
        }
        const call = request.method === "POST" ? (JSON.parse(body.toString() || "{}") as { method?: string; params?: { name?: string } }) : {};
        const upstream = await fetch(upstreamUrl, { method: request.method, headers, ...(request.method === "POST" ? { body } : {}) });
        const answer = Buffer.from(await upstream.arrayBuffer());
        if (call.method === "tools/call" && call.params?.name === tool) {
          calls += 1;
          // Deixa passar as `skip` primeiras; retem so a seguinte (a repeticao, depois da retomada, passa).
          if (calls === (options.skip ?? 0) + 1) {
            held += 1;
            await release.promise;
          }
        }
        const out: Record<string, string> = {};
        upstream.headers.forEach((value, name) => {
          if (!["content-length", "content-encoding", "transfer-encoding", "connection"].includes(name)) out[name] = value;
        });
        response.writeHead(upstream.status, out).end(answer);
      })().catch(() => response.destroy());
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`,
    held: () => held,
    release: release.resolve,
    close: () =>
      new Promise<void>((resolve) => {
        release.resolve();
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
