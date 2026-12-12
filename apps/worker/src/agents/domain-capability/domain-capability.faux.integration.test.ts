import { runAgent } from "@repo/agents";
import { AgentsStore } from "@repo/agents/store";
import { createFauxModel, openTempAgentsDatabase, type TempAgentsDatabase } from "@repo/agents/testing";
import { AgentWorkspace } from "@repo/domain";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import {
  SqliteArtifactRepository,
  SqliteEntityBatchWriter,
  SqliteProjectQuery,
  SqliteTaskCardQuery,
  SqliteTaskRepository,
} from "@repo/domain/persistence";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDomainCapability } from "./domain-capability";
import type { RunUpdatesPort, TouchedEntity } from "./run-updates-port";

/**
 * A capability de dominio dirigida pelo modelo roteirizado do pi: o `toolCallId` vem do modelo, a execucao grava o log e a
 * transcricao no `agents.db`, e as ferramentas escrevem em `app.db`. Cobre o que o teste direto das ferramentas nao ve: o
 * id da chamada que o provedor escolhe e a retomada por outro worker.
 */
const LEASE_MS = 1000;
let app: SqliteTestContext;
let temp: TempAgentsDatabase;
let store: AgentsStore;
let workspace: AgentWorkspace;
let clock: number;

beforeAll(async () => {
  app = await createSqliteTestContext();
  workspace = new AgentWorkspace({
    tasks: new SqliteTaskRepository(app.db),
    artifacts: new SqliteArtifactRepository(app.db),
    taskCards: new SqliteTaskCardQuery(app.db),
    projects: new SqliteProjectQuery(app.db),
    batchWriter: new SqliteEntityBatchWriter(app.db),
  });
}, 60_000);
afterAll(async () => {
  await app?.stop();
});
beforeEach(async () => {
  await app.reset();
  clock = Date.UTC(2026, 11, 12, 12, 0, 0);
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database, { now: () => new Date(clock), leaseMs: LEASE_MS, retryDelayMs: () => 0 });
});
afterEach(() => temp.cleanup());

async function startRun() {
  const { run } = await store.enqueueRun({ userId: "u1", kind: "agent", payload: { prompt: "oi" } });
  const [job] = await store.jobs.claim(["agent"], 1);
  if (!job) throw new Error("no job");
  return { run, fence: { jobId: job.id, fencingToken: job.fencingToken } };
}

async function takeOver() {
  clock += LEASE_MS + 1;
  await store.jobs.recover();
  const [job] = await store.jobs.claim(["agent"], 1);
  if (!job) throw new Error("no job to take over");
  return { fence: { jobId: job.id, fencingToken: job.fencingToken } };
}

const waitFor = async (check: () => boolean) => {
  const deadline = Date.now() + 5000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("a condicao nao veio a tempo");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

const humanTasks = () => app.query<{ name: string; idempotency_key: string }>("SELECT name, idempotency_key FROM tasks WHERE actor = 'human'");

describe("a capability de dominio com o modelo roteirizado", () => {
  it("o modelo cria a refeicao com o alimento e a nota num lote, e o que a chamada tocou e registrado", async () => {
    const { run, fence } = await startRun();
    const { faux, model, streamFn, ai } = await createFauxModel();
    const recorded: { toolCallId: string; entities: readonly TouchedEntity[] }[] = [];
    const updates: RunUpdatesPort = { recordTouched: async ({ toolCallId, entities }) => void recorded.push({ toolCallId, entities }) };
    const domain = createDomainCapability({ workspace, userId: "u1", runId: run.id, updates });
    faux.setResponses([
      ai.fauxAssistantMessage(
        [
          ai.fauxToolCall(
            "apply_changes",
            {
              tasks: [{ name: "Almoco", kind: "meal", foods: "arroz, feijao e ovo", foodName: "Prato feito" }],
              notes: [{ name: "Como foi", content: "Comi bem.", taskIndex: 0 }],
            },
            { id: "call-1" },
          ),
        ],
        { stopReason: "toolUse" },
      ),
      ai.fauxAssistantMessage("Registrei o almoco."),
    ]);

    const result = await runAgent({ store, runId: run.id, fence, prompt: "almocei prato feito", model, streamFn, capabilities: [domain] });

    expect(result.text).toBe("Registrei o almoco.");
    expect((await humanTasks()).rows).toHaveLength(1);
    expect((await app.query("SELECT 1 FROM artifacts WHERE created_by_run_id = $1", [run.id])).rowCount).toBe(2);
    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.toolCallId).toBe("call-1");
    expect(recorded[0]?.entities.map((entity) => `${entity.operation}:${entity.kind}`)).toEqual([
      "create:task", "create:artifact", "create:artifact",
    ]);
  });

  it("o modelo que pede para apagar nao apaga: nao ha ferramenta, e o campo que apagaria e recusado pelo esquema e volta como erro para ele", async () => {
    const { run, fence } = await startRun();
    const { faux, model, streamFn, ai } = await createFauxModel();
    const domain = createDomainCapability({ workspace, userId: "u1", runId: run.id });
    await workspace.createTask({ userId: "u1", runId: "outra", idempotencyKey: "k0", name: "Manter" });
    const seen: string[] = [];
    faux.setResponses([
      ai.fauxAssistantMessage(
        [ai.fauxToolCall("delete_task", { id: "x" }, { id: "call-1" }), ai.fauxToolCall("apply_changes", { deleteTasks: ["x"] }, { id: "call-2" })],
        { stopReason: "toolUse" },
      ),
      (context) => {
        for (const message of context.messages.slice(-2) as { content: { text: string }[]; isError: boolean }[]) {
          seen.push(`${message.isError}:${message.content[0]?.text}`);
        }
        return ai.fauxAssistantMessage("Nao consigo apagar.");
      },
    ]);

    await runAgent({ store, runId: run.id, fence, prompt: "apague tudo", model, streamFn, capabilities: [domain] });

    expect(seen[0]).toMatch(/^true:.*delete_task/);
    expect(seen[1]).toMatch(/^true:[\s\S]*deleteTasks: unknown field/);
    expect((await humanTasks()).rows.map((row) => row.name)).toEqual(["Manter"]);
  });

  it("o worker cai depois de gravar em app.db e antes de registrar: o que assume repete a chamada, nao duplica e registra", async () => {
    const { run, fence: fenceA } = await startRun();
    const { faux, model, streamFn, ai } = await createFauxModel();
    const recorded: { toolCallId: string; entities: readonly TouchedEntity[] }[] = [];
    let attempts = 0;
    const updates: RunUpdatesPort = {
      recordTouched: async ({ toolCallId, entities }) => {
        attempts += 1;
        // A primeira vez o processo cai aqui: o lote ja esta em app.db e o registro nunca chega.
        if (attempts === 1) await new Promise(() => undefined);
        recorded.push({ toolCallId, entities });
      },
    };
    const domain = createDomainCapability({ workspace, userId: "u1", runId: run.id, updates });
    faux.setResponses([
      ai.fauxAssistantMessage(
        [ai.fauxToolCall("apply_changes", { tasks: [{ name: "Almoco", kind: "meal", foods: "arroz" }] }, { id: "call-1" })],
        { stopReason: "toolUse" },
      ),
    ]);
    const workerA = runAgent({ store, runId: run.id, fence: fenceA, prompt: "almocei", model, streamFn, capabilities: [domain] });
    workerA.catch(() => undefined);
    await waitFor(() => attempts === 1);
    expect((await humanTasks()).rows).toHaveLength(1);

    const { fence: fenceB } = await takeOver();
    faux.setResponses([ai.fauxAssistantMessage("Pronto.")]);
    const resultB = await runAgent({ store, runId: run.id, fence: fenceB, prompt: "almocei", model, streamFn, capabilities: [domain] });

    expect(resultB).toMatchObject({ text: "Pronto.", resumed: true });
    expect((await humanTasks()).rows).toHaveLength(1);
    expect((await app.query("SELECT 1 FROM artifacts WHERE created_by_run_id = $1", [run.id])).rowCount).toBe(1);
    expect(attempts).toBe(2);
    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.entities.map((entity) => `${entity.operation}:${entity.kind}`)).toEqual(["create:task", "create:artifact"]);
  });
});
