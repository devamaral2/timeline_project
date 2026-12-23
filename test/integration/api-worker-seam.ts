import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ModelSelection, ResolvedModel } from "@repo/agents";
import { resolveProviderModel } from "@repo/agents";
import { AgentsStore, openAgentsDatabase, openUpToDateAgentsDatabase } from "@repo/agents/store";
import type { createFauxModel } from "@repo/agents/testing";
import { openUpToDateAppDatabase } from "@repo/domain/persistence";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import type { SqliteDatabase } from "@repo/sqlite";
import { setupServer } from "msw/node";
import { as } from "../../apps/api/src/testing/auth-badges";
import { createApiTestApp, type ApiTestApp } from "../../apps/api/src/testing/create-api-test-app";
import { createAgentsContext } from "../../apps/worker/src/agents";
import { contentOnlyModel } from "../../apps/worker/src/agents/injection-guard/testing";
import { fixedModels } from "../../apps/worker/src/agents/model-choice/testing";
import { AGENT_MODEL, AGENT_PROVIDER, modelMockHandlers } from "../e2e/model-mocks.mjs";

/**
 * A costura "API + worker" dos testes de integracao: a API de verdade (Fastify no loopback, `app.db` e `agents.db` temporarios)
 * e o runtime do worker no MESMO processo de teste, cada um com as proprias conexoes aos dois bancos, como em producao.
 * `apps/api` nao importa `apps/worker` (`test/arquitetura/fronteiras`), entao e daqui, de fora dos dois, que as suites que
 * precisam dos dois juntos os importam: toda suite "API + worker" mora numa pasta de `test/` e usa este arquivo.
 *
 * O modelo do worker tem dois jeitos:
 *  - `{ resolved }` (o de `createFauxModel` do `@repo/agents/testing`): o provedor roteirizado do pi, sem rede nem HTTP.
 *    E o jeito dos testes que dirigem cada resposta do modelo em codigo.
 *  - `{ http: true }`: o provedor `openrouter` de verdade do pi-ai, que faz chat completions por HTTP (SSE) contra o MESMO
 *    mock do e2e (`test/e2e/model-mocks.mjs`, roteiros em `AGENT_SCRIPTS`), servido por MSW neste processo (`startHttpModelMock`).
 *    E o jeito de provar o caminho de producao (resolucao do modelo, SDK, SSE) e de dividir os roteiros com o e2e.
 */

/** A chave de mentira do e2e: o provedor so precisa de uma credencial no ambiente para o modelo resolver. */
const MOCK_API_KEY = "e2e-mocked-key";
export const DEFAULT_LEASE_MS = 900;
/** A consulta do cancelamento do worker (e a espera maxima que a API reporta): independe do lease. */
export const DEFAULT_CANCEL_POLL_MS = 200;

export interface Frame {
  id: number;
  update: { seq: number; type: string; data: unknown };
}

export interface RunDto {
  id: string;
  status: string;
  projectId: string | null;
}

export interface DetailDto extends RunDto {
  project: { id: string; name: string } | null;
  tasks: { id: string; name: string; createdByRunId: string | null; project: { id: string } }[];
  artifacts: { id: string; name: string; createdByRunId: string | null }[];
}

export const FINAL_STATUSES = ["succeeded", "failed", "cancelled"];

export const until = async (check: () => Promise<boolean> | boolean, timeoutMs = 15_000, what = "a condicao") => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`${what} nao veio a tempo`);
};

/** Um worker: as proprias conexoes aos dois bancos e o contexto `agents` do worker de verdade. */
export interface SeamWorker {
  store: AgentsStore;
  appDatabase: SqliteDatabase;
  stop(): Promise<void>;
  /** Some sem se despedir: o agents.db deste worker fecha, o lease deixa de ser renovado. */
  crash(): void;
}

export interface StartWorkerOptions {
  /** O modelo roteirizado do pi (`createFauxModel`). */
  resolved?: Awaited<ReturnType<typeof createFauxModel>>;
  /** O provedor de verdade do pi-ai contra o mock HTTP: exige `startHttpModelMock()` antes. */
  http?: boolean;
  /** Outro `app.db` para este worker (os testes de queda seguram a escrita nele). */
  appDatabase?: SqliteDatabase;
  warnings?: string[];
  /** O modelo barato na nuvem (a roteadora e a conferencia); ausente, so a conferencia responde e o pedido vai ao agente geral. */
  freeModel?: Parameters<typeof createAgentsContext>[0]["freeModel"];
  /** A porta do esquema do mesmo modelo (o caminho rapido do banco e a pergunta do Roteador); ausente, sem ela. */
  freeSchema?: Parameters<typeof createAgentsContext>[0]["freeSchema"];
  /** Handlers de outros fluxos de IA, ao lado dos do contexto. */
  handlers?: Parameters<typeof createAgentsContext>[0]["handlers"];
  /**
   * O par do vault: com ele o turno de conversa roda pelo caminho de producao (a chave da pessoa no vault e o padrao dela,
   * spec #434). Sem ele, o modelo do teste vale como o padrao de qualquer pessoa.
   */
  vaultKeyring?: Parameters<typeof createAgentsContext>[0]["vaultKeyring"];
  /** O uso gratis (spec #436): a chave do app que o worker leu do ambiente. */
  freeUsage?: Parameters<typeof createAgentsContext>[0]["freeUsage"];
  /** So dos testes: o modelo das execucoes que nao sao conversa, por cima do padrao do andaime. */
  models?: Parameters<typeof createAgentsContext>[0]["models"];
  /** Os destinos do turno de conversa (`chat-turn`); ausente, os de producao. */
  chatTurn?: Parameters<typeof createAgentsContext>[0]["chatTurn"];
  pollMs?: number;
  /** A varredura das tarefas agendadas do worker (`scheduled-tasks`): o intervalo e o relogio. Ausente, a de producao (30 s). */
  scheduled?: Parameters<typeof createAgentsContext>[0]["scheduled"];
}

export interface ApiWorkerSeamOptions {
  leaseMs?: number;
  cancelPollMs?: number;
  /** Variaveis extras da API de teste. */
  apiEnv?: Record<string, string>;
  /** O ritmo do SSE da API (o padrao do teste e curto). */
  updates?: { pollMs: number; keepAliveMs: number };
}

export interface ApiWorkerSeam {
  app: ApiTestApp;
  appDb: SqliteTestContext;
  /** O diretorio temporario do `agents.db` (e do `AGENT_FILES_DIR` da API de teste). */
  dir: string;
  agentsPath: string;
  leaseMs: number;
  heartbeatMs: number;
  cancelPollMs: number;
  headers(userId: string): Record<string, string>;
  call<T = unknown>(userId: string, method: string, path: string, body?: unknown): Promise<{ status: number; json: T }>;
  /** Le o stream SSE de uma execucao ate ele fechar (ou ate `stopAfter` frames) e devolve os frames. */
  readStream(
    userId: string,
    runId: string,
    options?: { lastEventId?: number; after?: number; stopAfter?: number },
  ): Promise<{ status: number; frames: Frame[]; contentType: string | null }>;
  /** Espera a execucao chegar a um estado final e devolve o detalhe dela. */
  finished(userId: string, runId: string): Promise<DetailDto>;
  startWorker(options?: StartWorkerOptions): Promise<SeamWorker>;
  /** Para o que ficou de pe (workers); chame no `afterEach`. */
  stopWorkers(): Promise<void>;
  /** Fecha a API e apaga os bancos temporarios; chame no `afterAll`. */
  close(): Promise<void>;
}

/** A pessoa que administra nos testes de ponta a ponta da API com o worker: edita skills e agentes (#461). */
export const SEAM_ADMIN = "seam-owner";

export async function startApiWorkerSeam(options: ApiWorkerSeamOptions = {}): Promise<ApiWorkerSeam> {
  const leaseMs = options.leaseMs ?? DEFAULT_LEASE_MS;
  const cancelPollMs = options.cancelPollMs ?? DEFAULT_CANCEL_POLL_MS;
  const appDb = await createSqliteTestContext();
  const dir = mkdtempSync(join(tmpdir(), "agent-runs-seam-"));
  const agentsPath = join(dir, "agents.sqlite");
  openAgentsDatabase(agentsPath).close();
  const app = await createApiTestApp(
    {
      API_DATABASE_PATH: appDb.path,
      AGENT_FILES_DIR: dir,
      WORKER_AGENTS_LEASE_MS: String(leaseMs),
      WORKER_AGENTS_CANCEL_POLL_MS: String(cancelPollMs),
      ...options.apiEnv,
    },
    {
      agentsDatabasePath: agentsPath,
      agentRunUpdates: options.updates ?? { pollMs: 20, keepAliveMs: 200 },
    },
  );

  // Quem administra (#461): so a sessao que o auth marca com o papel `admin` mexe na configuracao do agente.
  const headers = (userId: string): Record<string, string> => as(userId, { sessionId: `session-${userId}`, admin: userId === SEAM_ADMIN });

  async function call<T = unknown>(userId: string, method: string, path: string, body?: unknown): Promise<{ status: number; json: T }> {
    const response = await fetch(`${app.url}${path}`, {
      method,
      headers: { ...headers(userId), ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, json: (text ? JSON.parse(text) : undefined) as T };
  }

  const workers: (() => Promise<void> | void)[] = [];
  const seam: ApiWorkerSeam = {
    app,
    appDb,
    dir,
    agentsPath,
    leaseMs,
    heartbeatMs: leaseMs / 3,
    cancelPollMs,
    headers,
    call,
    async readStream(userId, runId, streamOptions = {}) {
      const query = streamOptions.after === undefined ? "" : `?after=${streamOptions.after}`;
      const extra: Record<string, string> = streamOptions.lastEventId === undefined ? {} : { "last-event-id": String(streamOptions.lastEventId) };
      const response = await fetch(`${app.url}/api/agent-runs/${runId}/stream${query}`, { headers: { ...headers(userId), ...extra } });
      const contentType = response.headers.get("content-type");
      if (response.status !== 200 || !response.body) return { status: response.status, frames: [], contentType };
      const frames: Frame[] = [];
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let end: number;
        while ((end = buffer.indexOf("\n\n")) >= 0) {
          const block = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const id = /^id: (\d+)$/m.exec(block)?.[1];
          const data = /^data: (.*)$/m.exec(block)?.[1];
          if (id && data) frames.push({ id: Number(id), update: JSON.parse(data) });
        }
        if (streamOptions.stopAfter !== undefined && frames.length >= streamOptions.stopAfter) {
          await reader.cancel();
          break;
        }
      }
      return { status: 200, frames, contentType };
    },
    async finished(userId, runId) {
      await until(
        async () => FINAL_STATUSES.includes((await call<RunDto>(userId, "GET", `/api/agent-runs/${runId}`)).json.status),
        20_000,
        `o fim da execucao ${runId}`,
      );
      return (await call<DetailDto>(userId, "GET", `/api/agent-runs/${runId}`)).json;
    },
    async startWorker(workerOptions = {}) {
      const store = new AgentsStore(openUpToDateAgentsDatabase(agentsPath), { leaseMs, cancelPollMs });
      const appDatabase = openUpToDateAppDatabase(appDb.path);
      const sink = workerOptions.warnings ?? [];
      let personDefault: Parameters<typeof fixedModels>[0];
      if (workerOptions.http) {
        // O modelo sai do catalogo do pi-ai, como em producao, com a chave de mentira que o mock aceita.
        personDefault = { provider: AGENT_PROVIDER, model: AGENT_MODEL, resolveModel: (selection) => resolveProviderModel(selection, { apiKey: MOCK_API_KEY }) };
      } else if (workerOptions.resolved) {
        const { model, streamFn } = workerOptions.resolved;
        personDefault = { provider: "faux", model: "faux", resolveModel: async (_selection: ModelSelection): Promise<ResolvedModel> => ({ model, streamFn }) };
      } else {
        throw new Error("startWorker precisa de `resolved` (modelo roteirizado) ou de `http` (mock HTTP do modelo)");
      }
      const context = createAgentsContext({
        store,
        appDatabase: workerOptions.appDatabase ?? appDatabase,
        logger: { warn: (message: string) => sink.push(message), error: (message: string) => sink.push(message) },
        pollMs: workerOptions.pollMs ?? 15,
        // O worker pergunta ao auth quem administra (#461); aqui so a pessoa `SEAM_ADMIN` administra.
        isAdmin: async (userId: string) => userId === SEAM_ADMIN,
        // Sem o par do vault, o modelo do teste e o padrao de qualquer pessoa, em toda execucao.
        ...(workerOptions.models ? { models: workerOptions.models } : workerOptions.vaultKeyring ? {} : { models: fixedModels(personDefault) }),
        handlers: workerOptions.handlers,
        chatTurn: workerOptions.chatTurn,
        vaultKeyring: workerOptions.vaultKeyring,
        // Sem `freeModel` o worker de teste so tem a conferencia de conteudo (a chave do app que lhe falta e a da roteadora).
        freeModel: workerOptions.freeModel ?? contentOnlyModel(),
        ...(workerOptions.freeSchema ? { freeSchema: workerOptions.freeSchema } : {}),
        scheduled: workerOptions.scheduled,
        ...(workerOptions.freeUsage ? { freeUsage: workerOptions.freeUsage } : {}),
      });
      for (const feature of context.features) await feature.start();
      // Deixa o primeiro tick (comecado sem ser esperado) terminar: o SQLite do node e sincrono, e quem escreve no agents.db
      // por outra conexao, no mesmo processo, enquanto a transacao dele espera so um microtask, trava ate o busy_timeout.
      await new Promise((resolve) => setTimeout(resolve, 0));
      let down = false;
      const worker: SeamWorker = {
        store,
        appDatabase,
        async stop() {
          if (down) return;
          down = true;
          for (const feature of [...context.features].reverse()) await feature.stop();
          store.database.close();
          appDatabase.close();
        },
        crash() {
          down = true;
          store.database.close();
        },
      };
      workers.push(async () => {
        if (!down) await worker.stop();
      });
      return worker;
    },
    async stopWorkers() {
      for (const close of workers.splice(0).reverse()) await close();
    },
    async close() {
      await seam.stopWorkers();
      await app.close();
      await appDb.stop();
      rmSync(dir, { recursive: true, force: true });
    },
  };
  return seam;
}

/**
 * O mock HTTP do modelo (o mesmo `model-mocks.mjs` do e2e) servido por MSW neste processo, para o provedor `openrouter` do
 * pi-ai que o worker resolve de verdade (`startWorker({ http: true })`). O que nao e do mock passa adiante (a API de teste
 * esta no loopback; o resto cai no `network-guard`, que recusa host externo). A chave e a de mentira do e2e, entregue ao pi pelo andaime (`resolveProviderModel`), nunca pelo ambiente (#487). Devolve o que
 * desfaz tudo: chame no `afterAll`.
 */
export function startHttpModelMock(): () => void {
  const server = setupServer(...modelMockHandlers());
  server.listen({ onUnhandledRequest: "bypass" });
  return () => server.close();
}
