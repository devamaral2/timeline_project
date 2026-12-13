import { AgentsStore, openUpToDateAgentsDatabase } from "@repo/agents/store";
import { createFauxModel } from "@repo/agents/testing";
import { Artifact, Task } from "@repo/domain";
import { openUpToDateAppDatabase, SqliteArtifactRepository, SqliteCreatedByRunQuery, SqliteTaskRepository } from "@repo/domain/persistence";
import type { SqliteDatabase } from "@repo/sqlite";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { AgentsStoreRequestSource } from "../../apps/api/src/api-core/requests/compat/agents-store-request-source";
import type { RequestAppData } from "../../apps/api/src/api-core/requests/compat/ports";
import { RequestReadModel } from "../../apps/api/src/api-core/requests/compat/request-read-model";
import { agentWriteKey } from "../../apps/worker/src/agents/domain-capability/domain-capability";
import { type ApiWorkerSeam, type DetailDto, type RunDto, startApiWorkerSeam, until } from "../integration/api-worker-seam";

/**
 * A edicao por IA da entidade aberta (`entity-edit`) de ponta a ponta: a API de verdade e o runtime do worker no mesmo processo,
 * sobre `app.db` e `agents.db` temporarios, com o modelo roteirizado do pi. A rota `POST /api/requests/edit` ainda e a do
 * pipeline antigo (S22b a liga); quem aceita a execucao aqui e o store do `agents.db`, numa conexao a parte, como a API fara. A
 * leitura do pedido e a do modelo de leitura da S19.
 */
let seam: ApiWorkerSeam;
let agents: AgentsStore;
let appDatabase: SqliteDatabase;
let tasks: SqliteTaskRepository;
let artifacts: SqliteArtifactRepository;

beforeAll(async () => {
  seam = await startApiWorkerSeam();
  agents = new AgentsStore(openUpToDateAgentsDatabase(seam.agentsPath));
  appDatabase = openUpToDateAppDatabase(seam.appDb.path);
  tasks = new SqliteTaskRepository(appDatabase);
  artifacts = new SqliteArtifactRepository(appDatabase);
}, 120_000);
afterEach(() => seam.stopWorkers());
afterAll(async () => {
  agents?.database.close();
  appDatabase?.close();
  await seam?.close();
});

const call = <T = unknown>(userId: string, method: string, path: string, body?: unknown) => seam.call<T>(userId, method, path, body);
const query = <T>(sql: string, params?: unknown[]) => seam.appDb.query<T>(sql, params);

const accept = async (userId: string, payload: Record<string, unknown>) =>
  (await agents.enqueueRun({ userId, kind: "entity-edit", payload })).run;

const typesOf = async (userId: string, runId: string) => (await seam.readStream(userId, runId)).frames.map((frame) => frame.update.type);
const updatesOfType = async (userId: string, runId: string, type: string) =>
  (await seam.readStream(userId, runId)).frames.filter((frame) => frame.update.type === type).map((frame) => frame.update.data);

const noTask = {
  name: null, kind: null, status: null, priority: null, startedAt: null, estimatedFinishAt: null, finishedAt: null,
  description: null, tags: null, location: null, subtasks: [],
};
const subtaskOf = (name: string) => ({ name, status: null, priority: null, startedAt: null, estimatedFinishAt: null, description: null });

/** O que `GET /api/requests/:id` vai ler (S22a a liga): o modelo de leitura sobre o `agents.db` e o `app.db`. */
async function requestOf(userId: string, runId: string) {
  const created = new SqliteCreatedByRunQuery(appDatabase);
  const app: RequestAppData = {
    project: async () => ({ id: "personal", name: "diario", personal: true, glyph: "wave", glyphChosen: false, hue: null }),
    createdByRun: async (owner, id) => ({ tasks: await created.taskIdsOf(owner, id), artifacts: await created.artifactIdsOf(owner, id) }),
    describe: async (_owner, refs) => {
      const names = new Map<string, { name: string; artifactType?: string }>();
      for (const ref of refs) {
        const table = ref.kind === "task" ? "tasks" : "artifacts";
        const [row] = (await query<{ name: string; type?: string }>(
          `SELECT name${ref.kind === "artifact" ? ", type" : ""} FROM ${table} WHERE id = $1`,
          [ref.id],
        )).rows;
        if (row) names.set(`${ref.kind}:${ref.id}`, { name: row.name, ...(row.type ? { artifactType: row.type } : {}) } as { name: string });
      }
      return names;
    },
  };
  const lookup = await new RequestReadModel(new AgentsStoreRequestSource(agents), app).get(userId, runId);
  if (!lookup.found) throw new Error("a edicao devia existir como pedido");
  return lookup.request;
}

describe("edicao de tarefa", () => {
  test("o worker pega a execucao, edita a tarefa e cria as subtarefas ligadas a ela; o pedido lido pela S19 traz as duas entidades", async () => {
    const user = "edit-user-1";
    const task = await tasks.save(Task.create({ userId: user, name: "Pintar a sala", status: "todo" }));
    const resolved = await createFauxModel();
    resolved.faux.setResponses([
      resolved.ai.fauxAssistantMessage(
        JSON.stringify({ edits: [{ ...noTask, id: task.id, priority: "high", subtasks: [subtaskOf("Comprar a tinta"), subtaskOf("Lixar a parede")] }] }),
      ),
    ]);
    const run = await accept(user, { text: "urgente, e quebra em duas partes", entityType: "task", entityId: task.id });
    await seam.startWorker({ resolved });

    const detail = await seam.finished(user, run.id);

    expect(detail.status).toBe("succeeded");
    expect((await tasks.findById(task.id))?.priority).toBe("high");
    expect((await tasks.findById(task.id))?.revision).toBe(task.revision + 1);
    // So o que nasce na edicao leva a execucao e a chave de idempotencia (a tarefa editada ja existia).
    const created = (await query<{ name: string; idempotency_key: string; created_by_run_id: string }>(
      "SELECT name, idempotency_key, created_by_run_id FROM tasks WHERE created_by_run_id = $1 ORDER BY name",
      [run.id],
    )).rows;
    expect(created.map((row) => row.name)).toEqual(["Comprar a tinta", "Lixar a parede"]);
    expect(created.map((row) => row.idempotency_key).sort()).toEqual(
      [agentWriteKey(run.id, "entity-edit", 0), agentWriteKey(run.id, "entity-edit", 1)].sort(),
    );
    expect(detail.tasks.map((row) => [row.name, row.createdByRunId]).sort()).toEqual([
      ["Comprar a tinta", run.id],
      ["Lixar a parede", run.id],
    ]);

    const types = await typesOf(user, run.id);
    expect(types[0]).toBe("run.queued");
    expect(types.filter((type) => type === "usage")).toHaveLength(1);
    expect(types.indexOf("step.started")).toBeLessThan(types.indexOf("entity.touched"));
    expect(types.indexOf("entity.touched")).toBeLessThan(types.indexOf("step.finished"));
    expect(types.at(-1)).toBe("run.finished");

    const request = await requestOf(user, run.id);
    expect(request).toMatchObject({ kind: "request", route: "steps", status: "completed", text: "urgente, e quebra em duas partes" });
    expect(request.entities.map((entity) => [entity.kind, entity.name, entity.operation])).toEqual([
      ["task", "Pintar a sala", "update"],
      ["task", "Comprar a tinta", "create"],
      ["task", "Lixar a parede", "create"],
    ]);
    expect(request.steps.map((step) => [step.agent, step.label, step.status])).toEqual([["task-edit", "Editando tarefas", "completed"]]);
  });
});

describe("edicao de alimento", () => {
  test("a descricao nova reestima itens, totais e receita e o alimento editado aparece em entities", async () => {
    const user = "edit-user-2";
    const food = await artifacts.save(
      Artifact.create({
        userId: user,
        type: "food",
        name: "Almoço",
        data: {
          description: "arroz", items: [], totals: { totalCaloriesKcal: 200, totalProteinGrams: 4, totalCarbohydrateGrams: 40, totalFatGrams: 1, totalFiberGrams: 1 },
          recipe: { source: "model", ingredients: [], steps: ["Cozinhe."] }, nutritionSource: "model-estimate", generation: { status: "completed" },
        },
      }),
    );
    const resolved = await createFauxModel();
    const reply = (value: unknown) => resolved.ai.fauxAssistantMessage(JSON.stringify(value));
    resolved.faux.setResponses([
      reply({ edits: [{ id: food.id, name: null, description: "arroz e 2 ovos", tags: null }] }),
      reply({
        items: [{ food: "Ovo", portion: "2 un", approximateWeightGrams: 100, caloriesKcal: 150, macronutrients: { carbohydratesGrams: 1, proteinsGrams: 12, totalFatGrams: 10, fiberGrams: 0 } }],
        recipe: { source: "model", servings: 1, prepTimeMinutes: 5, ingredients: [{ name: "ovo", quantity: "2 un" }], steps: ["Frite."] },
      }),
    ]);
    const run = await accept(user, { text: "troque para arroz e ovo", entityType: "food_artifact", entityId: food.id });
    await seam.startWorker({ resolved });

    const detail = await seam.finished(user, run.id);

    expect(detail.status).toBe("succeeded");
    const [row] = (await query<{ data: string; revision: number }>("SELECT data, revision FROM artifacts WHERE id = $1", [food.id])).rows;
    expect(row?.revision).toBe(food.revision + 1);
    expect(JSON.parse(row?.data ?? "{}")).toMatchObject({ description: "arroz e 2 ovos", totals: { totalCaloriesKcal: 150 }, generation: { status: "completed" } });
    expect(await updatesOfType(user, run.id, "usage")).toHaveLength(2);
    const request = await requestOf(user, run.id);
    expect(request.entities).toEqual([{ kind: "artifact", id: food.id, name: "Almoço", artifactType: "food", operation: "update", linkedTo: [] }]);
  });
});

/** Segura a primeira transacao do `app.db` do worker A: `after` para logo depois da escrita, antes de a execucao registrar o resto. */
function heldDatabase(real: SqliteDatabase) {
  let reachedResolve!: () => void;
  const reached = new Promise<void>((resolve) => {
    reachedResolve = resolve;
  });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let first = true;
  const proxy = new Proxy(real, {
    get(target, property) {
      const value = Reflect.get(target, property, target) as unknown;
      if (property !== "transaction") return typeof value === "function" ? value.bind(target) : value;
      return async (...args: unknown[]) => {
        const hold = first;
        first = false;
        const result = await (value as (...inner: unknown[]) => Promise<unknown>).apply(target, args);
        if (hold) {
          reachedResolve();
          await gate;
        }
        return result;
      };
    },
  });
  return { database: proxy, reached, release };
}

describe("queda do worker", () => {
  test("o worker cai depois de gravar: o que assume grava a decisao guardada sem chamar o modelo, e a edicao e a subtarefa continuam uma so", async () => {
    const user = "edit-crash-1";
    const task = await tasks.save(Task.create({ userId: user, name: "Pintar", status: "todo" }));
    const resolved = await createFauxModel();
    resolved.faux.setResponses([
      resolved.ai.fauxAssistantMessage(JSON.stringify({ edits: [{ ...noTask, id: task.id, priority: "high", subtasks: [subtaskOf("Comprar a tinta")] }] })),
    ]);
    const run = await accept(user, { text: "urgente e com uma parte", entityType: "task", entityId: task.id });
    const heldDb = openUpToDateAppDatabase(seam.appDb.path);
    const held = heldDatabase(heldDb);
    const workerA = await seam.startWorker({ resolved, appDatabase: held.database });
    await held.reached;
    expect((await tasks.findById(task.id))?.priority).toBe("high");
    workerA.crash();

    // O segundo worker nao tem resposta nenhuma: se perguntasse ao modelo, a execucao falharia.
    resolved.faux.setResponses([]);
    await seam.startWorker({ resolved });
    const detail = await seam.finished(user, run.id);

    expect(detail.status).toBe("succeeded");
    expect((await tasks.findById(task.id))?.revision).toBe(task.revision + 1);
    expect(detail.tasks.map((row) => row.name)).toEqual(["Comprar a tinta"]);
    expect(await updatesOfType(user, run.id, "entity.touched")).toHaveLength(2);
    const types = await typesOf(user, run.id);
    expect(types.filter((type) => type === "usage")).toHaveLength(1);
    expect(types).toContain("job.lease_expired");
    held.release();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(detail.tasks).toHaveLength(1);
    expect((await query("SELECT 1 FROM tasks WHERE created_by_run_id = $1", [run.id])).rows).toHaveLength(1);
    heldDb.close();
  });
});

describe("cancelar", () => {
  test("a edicao cancelada pela API enquanto o modelo responde nao grava nada e termina cancelada", async () => {
    const user = "edit-cancel-1";
    const task = await tasks.save(Task.create({ userId: user, name: "Reunião", status: "todo" }));
    // Um modelo lento: a execucao fica `running` tempo de sobra, no meio da resposta.
    const resolved = await createFauxModel({ tokensPerSecond: 8 });
    resolved.faux.setResponses([resolved.ai.fauxAssistantMessage(`{"edits":[{"id":"${task.id}","name":"${"palavra ".repeat(200)}"}]}`)]);
    const run = await accept(user, { text: "renomeia", entityType: "task", entityId: task.id });
    await seam.startWorker({ resolved });
    await until(async () => (await call<RunDto>(user, "GET", `/api/agent-runs/${run.id}`)).json.status === "running", 15_000, "a execucao rodar");

    const cancel = await call<{ outcome: string }>(user, "POST", `/api/agent-runs/${run.id}/cancel`);
    expect(cancel.json.outcome).toBe("requested");
    const detail: DetailDto = await seam.finished(user, run.id);

    expect(detail.status).toBe("cancelled");
    expect((await tasks.findById(task.id))?.revision).toBe(task.revision);
    expect((await seam.readStream(user, run.id)).frames.at(-1)?.update).toMatchObject({ type: "run.finished", data: { status: "cancelled" } });
    expect((await requestOf(user, run.id)).status).toBe("cancelled");
  });
});

describe("falhas", () => {
  test("o alvo de outro usuario: a execucao falha como invalid_input com o texto predefinido, e o modelo nem e chamado", async () => {
    const user = "edit-fail-1";
    const stranger = await tasks.save(Task.create({ userId: "edit-fail-owner", name: "Alheia", status: "todo" }));
    const resolved = await createFauxModel();
    const run = await accept(user, { text: "renomeia", entityType: "task", entityId: stranger.id });
    await seam.startWorker({ resolved });

    const detail = await seam.finished(user, run.id);

    expect(detail.status).toBe("failed");
    expect(resolved.faux.state.callCount).toBe(0);
    expect((await tasks.findById(stranger.id))?.name).toBe("Alheia");
    const request = await requestOf(user, run.id);
    expect(request).toMatchObject({ status: "failed", errorCode: "invalid_input", message: "Não encontrei o item para editar." });
  });

  test("o modelo que nao muda nada: o passo falha com nothing_to_change e o pedido termina como falho", async () => {
    const user = "edit-fail-2";
    const task = await tasks.save(Task.create({ userId: user, name: "Reunião", status: "todo" }));
    const resolved = await createFauxModel();
    resolved.faux.setResponses([resolved.ai.fauxAssistantMessage(JSON.stringify({ edits: [] }))]);
    const run = await accept(user, { text: "nao muda nada", entityType: "task", entityId: task.id });
    await seam.startWorker({ resolved });

    const detail = await seam.finished(user, run.id);

    expect(detail.status).toBe("failed");
    const request = await requestOf(user, run.id);
    expect(request).toMatchObject({ status: "failed", message: "Não consegui concluir: editando tarefas." });
    expect(request.steps).toMatchObject([{ agent: "task-edit", status: "failed", errorCode: "nothing_to_change" }]);
    expect((await tasks.findById(task.id))?.revision).toBe(task.revision);
  });
});
