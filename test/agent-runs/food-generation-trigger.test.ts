import { AgentsStore, openUpToDateAgentsDatabase } from "@repo/agents/store";
import { createFauxModel } from "@repo/agents/testing";
import type { RequestDto } from "@repo/contracts";
import { requestSchema } from "@repo/contracts/schemas";
import { Artifact } from "@repo/domain";
import { openUpToDateAppDatabase, SqliteArtifactRepository } from "@repo/domain/persistence";
import { pendingFoodData } from "@repo/domain/testing";
import type { SqliteDatabase } from "@repo/sqlite";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { writeDestination } from "../../apps/worker/src/agents/chat-turn/destinations/write";
import { type ApiWorkerSeam, startApiWorkerSeam, startHttpModelMock, until } from "../integration/api-worker-seam";

/**
 * O gatilho da geracao dos nutrientes sobre os agentes (S14b da #354, D11), de ponta a ponta na costura API + worker: todo
 * alimento que nasce `pending` (rota de artefatos, rota de tarefas, `apply_changes` do chat, fala) abre exatamente uma
 * execucao `food-generation` no `agents.db` depois do commit, o handler do worker (S14) preenche o alimento, e nada disso toca
 * o pedido de construcao nem o job que o pipeline antigo abria no `app.db`. A queda entre o commit e a abertura da execucao
 * e reparada pela varredura do worker.
 */
let seam: ApiWorkerSeam;
let agents: AgentsStore;
let appDatabase: SqliteDatabase;
let artifacts: SqliteArtifactRepository;
let stopMock: () => void;
const DONE = ["completed", "failed", "cancelled", "interrupted"];

beforeAll(async () => {
  stopMock = startHttpModelMock();
  // Lease folgado: a API e o worker dividem a thread do teste.
  seam = await startApiWorkerSeam({ leaseMs: 6000 });
  agents = new AgentsStore(openUpToDateAgentsDatabase(seam.agentsPath));
  appDatabase = openUpToDateAppDatabase(seam.appDb.path);
  artifacts = new SqliteArtifactRepository(appDatabase);
}, 120_000);
afterEach(() => seam.stopWorkers());
afterAll(async () => {
  agents?.database.close();
  appDatabase?.close();
  await seam?.close();
  stopMock?.();
});

const call = <T = unknown>(userId: string, method: string, path: string, body?: unknown, headers?: Record<string, string>) =>
  headers ? fetchWith<T>(userId, method, path, body, headers) : seam.call<T>(userId, method, path, body);
async function fetchWith<T>(userId: string, method: string, path: string, body: unknown, extra: Record<string, string>) {
  const response = await fetch(`${seam.app.url}${path}`, { method, headers: { ...seam.headers(userId), "content-type": "application/json", ...extra }, body: JSON.stringify(body) });
  const text = await response.text();
  return { status: response.status, json: (text ? JSON.parse(text) : undefined) as T };
}
const rows = <T>(sql: string, params?: unknown[]) => seam.appDb.query<T>(sql, params).then((result) => result.rows);
const foodRuns = (userId: string) => agents.runs.list(userId, { kind: "food-generation", limit: 100 });
const foodOf = async (id: string) => {
  const [row] = await rows<{ data: string; revision: number }>("SELECT data, revision FROM artifacts WHERE id = $1", [id]);
  return { revision: row?.revision ?? 0, data: JSON.parse(row?.data ?? "{}") as { generation?: { status: string }; totals?: { totalCaloriesKcal: number } } };
};
const requestOf = async (user: string, id: string) => {
  await until(async () => DONE.includes((await call<RequestDto>(user, "GET", `/api/requests/${id}`)).json.status), 20_000, `o pedido ${id}`);
  const dto = (await call<RequestDto>(user, "GET", `/api/requests/${id}`)).json;
  expect(requestSchema.parse(dto)).toEqual(dto);
  return dto;
};
/** Nada do pipeline antigo: nenhuma linha de execucao de agente nasce e a fila de jobs do `app.db` nem existe mais (a 0020). */
const noLegacyRows = async () => {
  expect(await rows("SELECT 1 FROM tasks WHERE kind NOT IN ('common', 'meal', 'sleep', 'training')")).toHaveLength(0);
  expect(await rows("SELECT name FROM sqlite_schema WHERE name = 'jobs'")).toHaveLength(0);
};

describe("a API", () => {
  test("POST /api/artifacts de um alimento abre uma execucao food-generation, o worker o preenche e o pedido de alimento aparece em GET /api/requests/:id", async () => {
    const user = "food-trigger-api-1";
    const created = await call<{ artifactId: string }>(user, "POST", "/api/artifacts", { type: "food", data: { inputText: "alimento-http-arroz 1" } });
    expect(created.status).toBe(201);

    const [run] = await foodRuns(user);
    expect(await foodRuns(user)).toHaveLength(1);
    expect(run).toMatchObject({ kind: "food-generation", status: "queued", payload: { artifactId: created.json.artifactId, expectedRevision: 1, description: "alimento-http-arroz 1" } });
    expect((await call<RequestDto>(user, "GET", `/api/requests/${run.id}`)).json).toMatchObject({ kind: "request", route: "food", status: "queued" });

    await seam.startWorker({ http: true });
    const request = await requestOf(user, run.id);

    expect(request).toMatchObject({ route: "food", status: "completed" });
    expect(request.entities.map((entity) => [entity.kind, entity.artifactType, entity.id, entity.operation])).toEqual([["artifact", "food", created.json.artifactId, "update"]]);
    expect(await foodOf(created.json.artifactId)).toMatchObject({ revision: 2, data: { generation: { status: "completed" }, totals: { totalCaloriesKcal: 130 } } });
    expect(await foodRuns(user)).toHaveLength(1);
    await noLegacyRows();
  });

  test("a criacao repetida com a mesma Idempotency-Key devolve o alimento que ja existe e nao abre outra execucao", async () => {
    const user = "food-trigger-api-2";
    const headers = { "idempotency-key": "food-1" };
    const body = { type: "food", data: { inputText: "alimento-http-arroz 2" } };

    const first = await call<{ artifactId: string }>(user, "POST", "/api/artifacts", body, headers);
    const replay = await call<{ artifactId: string }>(user, "POST", "/api/artifacts", body, headers);

    expect(replay.json).toEqual(first.json);
    expect(await foodRuns(user)).toHaveLength(1);
  });

  test("POST /api/tasks com um alimento que nasce junto abre uma execucao, e o alimento herda o projeto da tarefa", async () => {
    const user = "food-trigger-api-3";
    const task = await call<{ id: string }>(user, "POST", "/api/tasks", { name: "Almoco", kind: "meal", artifacts: [{ type: "food", data: { inputText: "alimento-http-arroz 3" } }] });
    expect(task.status).toBe(201);

    const [run] = await foodRuns(user);
    expect(await foodRuns(user)).toHaveLength(1);
    const [food] = await rows<{ id: string; revision: number; project_id: string }>("SELECT id, revision, project_id FROM artifacts WHERE user_id = $1 AND type = 'food'", [user]);
    expect(run.payload).toMatchObject({ artifactId: food.id, expectedRevision: food.revision });
    expect(run.projectId).toBe(food.project_id);

    await seam.startWorker({ http: true });
    await requestOf(user, run.id);
    expect((await foodOf(food.id)).data.generation?.status).toBe("completed");
    await noLegacyRows();
  });
});

describe("o worker", () => {
  test("apply_changes de uma refeicao abre exatamente uma execucao, mesmo se a chamada da ferramenta for repetida", async () => {
    const user = "food-trigger-worker-1";
    const resolved = await createFauxModel();
    const call1 = () =>
      resolved.ai.fauxAssistantMessage(
        [resolved.ai.fauxToolCall("apply_changes", { tasks: [{ name: "Almoco", kind: "meal", foods: "arroz e feijao" }] } as never, { id: "call-1" })],
        { stopReason: "toolUse" },
      );
    resolved.faux.setResponses([call1(), call1(), resolved.ai.fauxAssistantMessage("Registrei.")]);
    const { conversation } = await agents.conversations.create({ userId: user });
    const { run: turn } = await agents.enqueueTurn(conversation.id, { userId: user, turnId: "food-t1", payload: { text: "almocei", route: "steps" } });
    // O handler da geracao fica de fora: o modelo roteirizado e so do turno, e o que se prova aqui e a execucao aberta.
    await seam.startWorker({ resolved, chatTurn: { destinations: [writeDestination], resolveDestination: () => "write" }, handlers: { "food-generation": async () => ({ outcome: "held" }) } });
    await seam.finished(user, turn.id);

    const [food] = await rows<{ id: string; revision: number }>("SELECT id, revision FROM artifacts WHERE user_id = $1 AND type = 'food'", [user]);
    expect(await rows("SELECT 1 FROM artifacts WHERE user_id = $1 AND type = 'food'", [user])).toHaveLength(1);
    const runs = await foodRuns(user);
    expect(runs).toHaveLength(1);
    expect(runs[0].payload).toMatchObject({ artifactId: food.id, expectedRevision: food.revision, description: "arroz e feijao" });
    await noLegacyRows();
  });

  test("a refeicao falada abre uma execucao e o handler S14 completa o alimento", async () => {
    const user = "food-trigger-worker-2";
    const resolved = await createFauxModel();
    const reply = (value: unknown) => resolved.ai.fauxAssistantMessage(JSON.stringify(value));
    resolved.faux.setResponses([
      reply({
        type: "food", routineName: "", foodInputText: "arroz e feijao", sleepHours: null, sleepScore: null, workoutKind: "free",
        workoutDurationMinutes: null, workoutCalories: null, workoutDistanceKm: null, startTimeOfDay: "", startOffsetMinutes: null,
        durationMinutes: null, endTimeOfDay: "", placeName: "",
      }),
      reply({
        items: [{ food: "Arroz", portion: "1 prato", approximateWeightGrams: 150, caloriesKcal: 200, macronutrients: { carbohydratesGrams: 40, proteinsGrams: 4, totalFatGrams: 1, fiberGrams: 2 } }],
        recipe: { source: "model", servings: 1, prepTimeMinutes: 30, ingredients: [{ name: "Arroz", quantity: "150 g" }], steps: ["Cozinhe."] },
      }),
    ]);
    const meal = (await agents.enqueueRun({ userId: user, kind: "voice", payload: { transcript: "almocei arroz e feijao" } })).run;
    await seam.startWorker({ resolved });
    await seam.finished(user, meal.id);

    await until(async () => (await foodRuns(user)).length === 1, 10_000, "a execucao food-generation");
    const [run] = await foodRuns(user);
    await seam.finished(user, run.id);
    const [food] = await rows<{ id: string }>("SELECT id FROM artifacts WHERE created_by_run_id = $1", [meal.id]);
    expect(await foodRuns(user)).toHaveLength(1);
    expect(await foodOf(food.id)).toMatchObject({ revision: 2, data: { generation: { status: "completed" }, totals: { totalCaloriesKcal: 200 } } });
    await noLegacyRows();
  });

  test("editar um alimento ja calculado (entity-edit) nao abre execucao: so o alimento que nasce pendente a pede", async () => {
    const user = "food-trigger-worker-3";
    const food = await artifacts.save(
      Artifact.create({
        userId: user, type: "food", name: "Almoco",
        data: { description: "arroz", items: [], totals: { totalCaloriesKcal: 200, totalProteinGrams: 4, totalCarbohydrateGrams: 40, totalFatGrams: 1, totalFiberGrams: 1 }, recipe: { source: "model", ingredients: [], steps: ["Cozinhe."] }, nutritionSource: "model-estimate", generation: { status: "completed" } },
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
    const edit = (await agents.enqueueRun({ userId: user, kind: "entity-edit", payload: { text: "troque para arroz e ovo", entityType: "food_artifact", entityId: food.id } })).run;
    await seam.startWorker({ resolved });
    await seam.finished(user, edit.id);

    expect(await foodRuns(user)).toHaveLength(0);
    expect((await foodOf(food.id)).data.generation?.status).toBe("completed");
  });
});

describe("a janela de queda (o alimento gravado e a execucao nao nasceram juntos)", () => {
  test("o alimento gravado sem execucao ganha uma, uma so vez, pela varredura do worker, e o handler o completa", async () => {
    const user = "food-trigger-sweep-1";
    // Este `app.db` nao tem a porta registrada: e a gravacao que o processo largou antes de abrir a execucao.
    const food = await artifacts.save(Artifact.create({ userId: user, type: "food", name: "Jantar", data: pendingFoodData("alimento-http-arroz 4") }));
    expect(await foodRuns(user)).toHaveLength(0);
    // Ainda dentro da carencia, a varredura nao toca nele (a abertura direta e a que vale).
    const first = await seam.startWorker({ http: true });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await foodRuns(user)).toHaveLength(0);
    await first.stop();

    // Passada a carencia, o primeiro tick de um worker que sobe repara o que faltou.
    await seam.appDb.query("UPDATE artifacts SET updated_at = $1 WHERE id = $2", [new Date(Date.now() - 10 * 60_000).toISOString(), food.id]);
    await seam.startWorker({ http: true });
    await until(async () => (await foodRuns(user)).length === 1, 10_000, "a varredura abrir a execucao");
    const [run] = await foodRuns(user);
    await requestOf(user, run.id);

    expect(await foodRuns(user)).toHaveLength(1);
    expect((await foodOf(food.id)).data.generation?.status).toBe("completed");
    await noLegacyRows();
  });
});
