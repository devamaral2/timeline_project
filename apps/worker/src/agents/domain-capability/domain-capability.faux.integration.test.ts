import { runAgent } from "@repo/agents";
import { AgentsStore } from "@repo/agents/store";
import { createFauxModel, openTempAgentsDatabase, type TempAgentsDatabase } from "@repo/agents/testing";
import { createTranscriptionRunsPort } from "../reported-runs/transcription/transcription-runs-port";
import { AgentWorkspace, Artifact } from "@repo/domain";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import {
  SqliteArtifactRepository,
  SqliteEntityBatchWriter,
  SqliteProjectQuery,
  SqliteRecurrenceRepository,
  SqliteTaskCardQuery,
  SqliteTaskRepository,
  SqliteTranscriptionRequestPlanner,
  SqliteWorkoutCatalog,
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
const origins = { current: async () => "model" as const, markOutsideRead: async () => {} };
let app: SqliteTestContext;
let temp: TempAgentsDatabase;
let store: AgentsStore;
let workspace: AgentWorkspace;
let clock: number;

beforeAll(async () => {
  app = await createSqliteTestContext();
}, 60_000);
afterAll(async () => {
  await app?.stop();
});
beforeEach(async () => {
  await app.reset();
  clock = Date.UTC(2026, 11, 12, 12, 0, 0);
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database, { now: () => new Date(clock), leaseMs: LEASE_MS, retryDelayMs: () => 0 });
  const artifacts = new SqliteArtifactRepository(app.db);
  const taskCards = new SqliteTaskCardQuery(app.db);
  const recurrences = new SqliteRecurrenceRepository(app.db);
  workspace = new AgentWorkspace({
    tasks: new SqliteTaskRepository(app.db),
    artifacts,
    taskCards,
    projects: new SqliteProjectQuery(app.db),
    recurrences,
    workouts: new SqliteWorkoutCatalog(app.db),
    transcriptions: new SqliteTranscriptionRequestPlanner({ runs: createTranscriptionRunsPort(store, async () => ({ credential: "own" })), taskCards, artifacts, recurrences }),
    batchWriter: new SqliteEntityBatchWriter(app.db),
  });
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

const humanTasks = () => app.query<{ name: string; idempotency_key: string }>("SELECT name, idempotency_key FROM tasks");

describe("a capability de dominio com o modelo roteirizado", () => {
  it("o modelo cria a refeicao com o alimento e a nota num lote, e o que a chamada tocou e registrado", async () => {
    const { run, fence } = await startRun();
    const { faux, model, streamFn, ai } = await createFauxModel();
    const recorded: { toolCallId: string; entities: readonly TouchedEntity[] }[] = [];
    const updates: RunUpdatesPort = { recordTouched: async ({ toolCallId, entities }) => void recorded.push({ toolCallId, entities }) };
    const domain = createDomainCapability({ workspace, userId: "u1", runId: run.id, updates, origins });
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
    const domain = createDomainCapability({ workspace, userId: "u1", runId: run.id, origins });
    await workspace.createTask({ userId: "u1", runId: "outra", idempotencyKey: "k0", name: "Manter", origin: "model" });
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
    const domain = createDomainCapability({ workspace, userId: "u1", runId: run.id, updates, origins });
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

  /** O processo cai depois de gravar em `app.db` e antes de registrar; o worker que assume repete a chamada com o mesmo `toolCallId`. */
  async function crashAfterWriteThenTakeOver(toolCall: { name: string; args: object }, userPrompt: string) {
    const { run, fence: fenceA } = await startRun();
    const { faux, model, streamFn, ai } = await createFauxModel();
    let attempts = 0;
    const updates: RunUpdatesPort = {
      recordTouched: async () => {
        attempts += 1;
        if (attempts === 1) await new Promise(() => undefined);
      },
    };
    const domain = createDomainCapability({ workspace, userId: "u1", runId: run.id, updates, origins });
    faux.setResponses([ai.fauxAssistantMessage([ai.fauxToolCall(toolCall.name, toolCall.args as never, { id: "call-1" })], { stopReason: "toolUse" })]);
    const workerA = runAgent({ store, runId: run.id, fence: fenceA, prompt: userPrompt, model, streamFn, capabilities: [domain] });
    workerA.catch(() => undefined);
    await waitFor(() => attempts === 1);
    return {
      run,
      resume: async () => {
        const { fence: fenceB } = await takeOver();
        faux.setResponses([ai.fauxAssistantMessage("Pronto.")]);
        return runAgent({ store, runId: run.id, fence: fenceB, prompt: userPrompt, model, streamFn, capabilities: [domain] });
      },
    };
  }

  it("o modelo cria uma serie e o worker que assume repete a chamada: uma serie e uma ocorrencia so", async () => {
    const crashed = await crashAfterWriteThenTakeOver(
      { name: "apply_changes", args: { series: [{ name: "Corrida", kind: "training", frequency: "weekly", weekdays: ["mon"], timeOfDay: "07:00" }] } },
      "toda segunda corrida as 7",
    );
    expect((await app.query("SELECT 1 FROM recurrences")).rowCount).toBe(1);

    const resumed = await crashed.resume();

    expect(resumed).toMatchObject({ text: "Pronto.", resumed: true });
    expect((await app.query("SELECT 1 FROM recurrences")).rowCount).toBe(1);
    const occurrences = await app.query<{ idempotency_key: string; created_by_run_id: string }>(
      "SELECT idempotency_key, created_by_run_id FROM tasks WHERE recurrence_id IS NOT NULL",
    );
    expect(occurrences.rows).toHaveLength(1);
    expect(occurrences.rows[0]?.created_by_run_id).toBe(crashed.run.id);
  });

  it("o modelo cria um projeto novo com tarefa e o video do YouTube num lote so, e a repeticao nao duplica nada", async () => {
    const crashed = await crashAfterWriteThenTakeOver(
      {
        name: "apply_changes",
        args: {
          tasks: [{ name: "Planejar a viagem", project: "Viagem ao Chile" }],
          notes: [{ name: "Para ver depois", content: "https://youtu.be/dQw4w9WgXcQ" }],
        },
      },
      "guarde o video e crie o projeto da viagem",
    );
    expect((await app.query("SELECT 1 FROM projects WHERE name = 'Viagem ao Chile'")).rowCount).toBe(1);

    await crashed.resume();

    expect((await app.query("SELECT 1 FROM projects WHERE name = 'Viagem ao Chile'")).rowCount).toBe(1);
    // O pedido e uma execucao so do agents.db, liberada uma vez: a repeticao do lote nao abre outra.
    expect(await store.runs.list("u1", { kind: "transcription" })).toMatchObject([{ status: "queued", phase: "awaiting_transcription" }]);
    expect((await app.query("SELECT 1 FROM tasks WHERE kind = 'save_content_with_transcription'")).rowCount).toBe(0);
    expect((await app.query("SELECT 1 FROM artifacts WHERE type = 'youtube_transcript'")).rowCount).toBe(1);
    expect((await app.query("SELECT 1 FROM artifacts WHERE type = 'text'")).rowCount).toBe(0);
  });

  it("o modelo corrige o treino com a lista completa: o servidor da o nome e soma as calorias, e repetir nao muda nada", async () => {
    const training = await new SqliteArtifactRepository(app.db).save(
      Artifact.create({ userId: "u1", type: "training", data: { workouts: [], caloriesBurned: 0 } }),
    );
    const { run, fence } = await startRun();
    const { faux, model, streamFn, ai } = await createFauxModel();
    const domain = createDomainCapability({ workspace, userId: "u1", runId: run.id, origins });
    const edit = { id: training.id, workouts: [{ workoutCode: "running", duration: 30, calories: 300, pace: 5, distance: 6 }, { workoutCode: "free", duration: 10, calories: 50 }] };
    faux.setResponses([
      ai.fauxAssistantMessage([ai.fauxToolCall("update_artifact", edit as never, { id: "call-1" })], { stopReason: "toolUse" }),
      ai.fauxAssistantMessage([ai.fauxToolCall("update_artifact", edit as never, { id: "call-2" })], { stopReason: "toolUse" }),
      ai.fauxAssistantMessage("Treino corrigido."),
    ]);

    await runAgent({ store, runId: run.id, fence, prompt: "corrija o treino", model, streamFn, capabilities: [domain] });

    const stored = await new SqliteArtifactRepository(app.db).findById(training.id);
    const data = stored?.data as { workouts: { workoutName: string }[]; caloriesBurned: number };
    expect(data.caloriesBurned).toBe(350);
    expect(data.workouts.map((workout) => workout.workoutName)).toEqual(["Corrida", "Livre"]);
    // A segunda chamada (outro toolCallId, mesmos valores) nao mudou nada.
    expect(stored?.revision).toBe(2);
  });
});
