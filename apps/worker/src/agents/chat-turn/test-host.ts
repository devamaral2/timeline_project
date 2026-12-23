import { AgentWorker } from "@repo/agents";
import { AgentsStore } from "@repo/agents/store";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "@repo/agents/testing";
import { AgentWorkspace, type PlaceResolver } from "@repo/domain";
import { SqliteArtifactRepository, SqliteCustomTypeRepository, SqliteEntityBatchWriter, SqliteProjectQuery, SqliteRecurrenceRepository, SqliteTaskCardQuery, SqliteTaskRepository } from "@repo/domain/persistence";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { fakeContentModel } from "../injection-guard/testing";
import { createChatTurnHandler, type ChatTurnHandlerOptions } from "./chat-turn";
import type { Destination } from "./destination";

/**
 * SO PARA TESTES: o handler do `chat-turn` rodado pelo laco de verdade do worker (`AgentWorker`) sobre um `agents.db` e um
 * `app.db` temporarios. Cada suite chama `open()` no `beforeAll`/`beforeEach` e `close()` no `afterAll`/`afterEach`.
 */
export interface TurnHost {
  app: SqliteTestContext;
  workspace: AgentWorkspace;
  store: AgentsStore;
  temp: TempAgentsDatabase;
  /** Roda o worker com o handler montado e espera a execucao chegar a um estado final. */
  runTurn(runId: string, options?: Partial<ChatTurnHandlerOptions>): Promise<NonNullable<Awaited<ReturnType<AgentsStore["runs"]["get"]>>>>;
  /** O log da execucao sem o ciclo dela (`run.*`, `job.*`). */
  log(runId: string): Promise<{ type: string; payload: unknown }[]>;
  worker(): AgentWorker | undefined;
  /** Para o worker e apaga o `agents.db` temporario. */
  reset(): Promise<void>;
  close(): Promise<void>;
}

/** Um destino que so devolve o proprio nome: mostra qual o resolvedor escolheu. */
export const namedDestination = (name: string, text = name): Destination => ({ name, run: async () => ({ text }) });

export async function openTurnHost({ places }: { places?: PlaceResolver } = {}): Promise<TurnHost> {
  const app = await createSqliteTestContext();
  const workspace = new AgentWorkspace({
    tasks: new SqliteTaskRepository(app.db),
    artifacts: new SqliteArtifactRepository(app.db),
    taskCards: new SqliteTaskCardQuery(app.db),
    projects: new SqliteProjectQuery(app.db),
    recurrences: new SqliteRecurrenceRepository(app.db),
    customTypes: new SqliteCustomTypeRepository(app.db),
    batchWriter: new SqliteEntityBatchWriter(app.db),
    places,
  });
  const host: TurnHost = {
    app,
    workspace,
    store: undefined as unknown as AgentsStore,
    temp: undefined as unknown as TempAgentsDatabase,
    async runTurn(runId, options = {}) {
      const handler = createChatTurnHandler({ workspace, appDatabase: app.database, freeModel: fakeContentModel(), ...options });
      const worker = new AgentWorker({ store: host.store, handlers: { "chat-turn": handler }, heartbeatMs: 0 });
      current = worker;
      await worker.tick();
      await worker.idle();
      const run = await host.store.runs.get(runId);
      if (!run) throw new Error("run sumiu");
      return run;
    },
    async log(runId) {
      return (await host.store.log.read(runId)).filter((entry) => !entry.type.startsWith("run.") && !entry.type.startsWith("job."));
    },
    worker: () => current,
    async reset() {
      await current?.shutdown();
      current = undefined;
      host.temp?.cleanup();
      host.temp = openTempAgentsDatabase();
      host.store = new AgentsStore(host.temp.database, { cancelPollMs: 20 });
    },
    async close() {
      await current?.shutdown();
      host.temp?.cleanup();
      await app.stop();
    },
  };
  let current: AgentWorker | undefined;
  await host.reset();
  return host;
}
