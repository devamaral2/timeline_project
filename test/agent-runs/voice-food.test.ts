import { AgentsStore, openUpToDateAgentsDatabase } from "@repo/agents/store";
import { createFauxModel } from "@repo/agents/testing";
import { parseAgentRunUpdateData } from "@repo/contracts/agent-runs";
import { Artifact } from "@repo/domain";
import { openUpToDateAppDatabase, SqliteArtifactRepository, SqliteCreatedByRunQuery } from "@repo/domain/persistence";
import { pendingFoodData } from "@repo/domain/testing";
import type { SqliteDatabase } from "@repo/sqlite";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { AgentsStoreRequestSource } from "../../apps/api/src/api-core/requests/compat/agents-store-request-source";
import type { RequestAppData } from "../../apps/api/src/api-core/requests/compat/ports";
import { RequestReadModel } from "../../apps/api/src/api-core/requests/compat/request-read-model";
import { AGENT_MODEL } from "../e2e/model-mocks.mjs";
import { agentWriteKey } from "../../apps/worker/src/agents/domain-capability/domain-capability";
import { type ApiWorkerSeam, type DetailDto, type RunDto, startApiWorkerSeam, startHttpModelMock, until } from "../integration/api-worker-seam";

/**
 * Os fluxos `voice` e `food-generation` de ponta a ponta: a API de verdade e o runtime do worker no mesmo processo, sobre
 * `app.db` e `agents.db` temporarios. Aqui as execucoes `voice` e `food-generation` de teste entram pelo store do `agents.db`, numa conexao a parte
 * (a API as cria pelas rotas, ver `requests-standalone-create` e `food-generation-trigger`). A fala e a geracao falam com o modelo pelo caminho de producao (o
 * provedor `openrouter` do pi-ai contra o mock HTTP do e2e) ou pelo provedor roteirizado, quando o teste dirige cada resposta.
 */
let seam: ApiWorkerSeam;
let agents: AgentsStore;
let appDatabase: SqliteDatabase;
let artifacts: SqliteArtifactRepository;
let stopMock: () => void;

beforeAll(async () => {
  stopMock = startHttpModelMock();
  seam = await startApiWorkerSeam();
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

const call = <T = unknown>(userId: string, method: string, path: string, body?: unknown) => seam.call<T>(userId, method, path, body);
const query = <T>(sql: string, params?: unknown[]) => seam.appDb.query<T>(sql, params);

const accept = async (userId: string, kind: "voice" | "food-generation", payload: unknown, maxAttempts?: number) =>
  (await agents.enqueueRun({ userId, kind, payload, maxAttempts })).run;

const taskRows = async (runId: string) =>
  (await query<{ id: string; name: string; description: string | null; idempotency_key: string; created_by_run_id: string }>(
    "SELECT id, name, description, idempotency_key, created_by_run_id FROM tasks WHERE created_by_run_id = $1",
    [runId],
  )).rows;

const typesOf = async (userId: string, runId: string) => (await seam.readStream(userId, runId)).frames.map((frame) => frame.update.type);
const updatesOfType = async (userId: string, runId: string, type: string) =>
  (await seam.readStream(userId, runId)).frames.filter((frame) => frame.update.type === type).map((frame) => frame.update.data);

describe("voz", () => {
  test("a fala vira a tarefa pelo caminho de producao do modelo: o worker pega a execucao, grava voice.parsed e a tarefa fica achavel pela execucao", async () => {
    const user = "voice-user-1";
    const run = await accept(user, "voice", { transcript: "voz-http-tarefa 1: comecei a estudar" });
    await seam.startWorker({ http: true });

    const detail = await seam.finished(user, run.id);

    expect(detail.status).toBe("succeeded");
    // O que S19 le para o `entities` do pedido: a tarefa criada pela execucao.
    expect(detail.tasks.map((task) => [task.name, task.createdByRunId])).toEqual([["Estudar pelo mock", run.id]]);
    const [row] = await taskRows(run.id);
    expect(row).toMatchObject({
      description: "voz-http-tarefa 1: comecei a estudar",
      idempotency_key: agentWriteKey(run.id, "voice", 0),
      created_by_run_id: run.id,
    });

    const [parsed] = await updatesOfType(user, run.id, "voice.parsed");
    expect(parseAgentRunUpdateData("voice.parsed", parsed)?.success).toBe(true);
    expect(parsed).toMatchObject({ command: { action: "create_task", input: { name: "Estudar pelo mock", kind: "common" } } });
    const types = await typesOf(user, run.id);
    expect(types.indexOf("voice.parsed")).toBeLessThan(types.indexOf("entity.touched"));
    expect(types).toContain("usage");
    expect(types.at(-1)).toBe("run.finished");
    expect(await updatesOfType(user, run.id, "entity.touched")).toEqual([{ kind: "task", id: row?.id, operation: "create", linkedTo: [] }]);
  });

  test("a tarefa criada aparece em entities do pedido, lido pelo modelo de leitura de /api/requests (S19) com o nome de hoje", async () => {
    const user = "voice-user-req";
    const run = await accept(user, "voice", { transcript: "voz-http-tarefa 3" });
    await seam.startWorker({ http: true });
    await seam.finished(user, run.id);

    // A rota GET /api/requests/:id ainda le so o armazenamento antigo (S22a a liga); o modelo de leitura e o que ela vai chamar.
    const created = new SqliteCreatedByRunQuery(appDatabase);
    const app: RequestAppData = {
      project: async () => ({ id: "personal", name: "diario", personal: true, glyph: "wave", glyphChosen: false, hue: null }),
      createdByRun: async (userId, runId) => ({ tasks: await created.taskIdsOf(userId, runId), artifacts: await created.artifactIdsOf(userId, runId) }),
      describe: async (userId, refs) => {
        const names = new Map<string, { name: string }>();
        for (const ref of refs) {
          const table = ref.kind === "task" ? "tasks" : "artifacts";
          const [row] = (await query<{ name: string }>(`SELECT name FROM ${table} WHERE id = $1 AND user_id = $2`, [ref.id, userId])).rows;
          if (row) names.set(`${ref.kind}:${ref.id}`, { name: row.name });
        }
        return names;
      },
    };
    const lookup = await new RequestReadModel(new AgentsStoreRequestSource(agents), app).get(user, run.id);

    if (!lookup.found) throw new Error("a fala devia existir como pedido");
    const [row] = await taskRows(run.id);
    expect(lookup.request).toMatchObject({ route: "voice", status: "completed", text: "voz-http-tarefa 3" });
    expect(lookup.request.entities).toEqual([{ kind: "task", id: row?.id, name: "Estudar pelo mock", operation: "create", linkedTo: [] }]);
  });

  test("a janela dita parte do instante em que a execucao foi aceita (resolvida no fuso de Sao Paulo)", async () => {
    const user = "voice-user-2";
    const run = await accept(user, "voice", { transcript: "voz-http-tarefa 2" });
    await seam.startWorker({ http: true });
    await seam.finished(user, run.id);

    const [row] = (await query<{ started_at: string; estimated_finish_at: string }>(
      "SELECT started_at, estimated_finish_at FROM tasks WHERE created_by_run_id = $1",
      [run.id],
    )).rows;
    const accepted = (await agents.runs.get(run.id))?.createdAt.getTime() ?? 0;
    // O mock diz "comecei ha 15 minutos, por 30": o inicio e createdAt - 15 min e o fim, 30 min depois.
    expect(new Date(row?.started_at ?? "").getTime()).toBe(accepted - 15 * 60_000);
    expect(new Date(row?.estimated_finish_at ?? "").getTime()).toBe(accepted + 15 * 60_000);
  });

  test("a refeicao falada cria o alimento pendente junto, e uma execucao food-generation o preenche", async () => {
    const user = "voice-user-3";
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
    await seam.startWorker({ resolved });

    const meal = await accept(user, "voice", { transcript: "almocei arroz e feijao" });
    const mealDetail = await seam.finished(user, meal.id);
    expect(mealDetail.status).toBe("succeeded");
    const [food] = (await query<{ id: string; name: string; revision: number; data: string }>(
      "SELECT id, name, revision, data FROM artifacts WHERE created_by_run_id = $1",
      [meal.id],
    )).rows;
    // A execucao food-generation ja pode ter preenchido o alimento: o que nasce pendente e dito pelo payload dela (revisao 1).
    expect(JSON.parse(food?.data ?? "{}")).toMatchObject({ description: "arroz e feijao" });
    expect(mealDetail.artifacts.map((artifact) => artifact.id)).toEqual([food?.id]);

    // O alimento que nasce pendente abre a execucao food-generation depois do commit (S14b): o handler a pega e o preenche.
    await until(async () => (await agents.runs.list(user, { kind: "food-generation", limit: 10 })).length === 1, 10_000, "a execucao food-generation");
    const [generation] = await agents.runs.list(user, { kind: "food-generation", limit: 10 });
    const detail = await seam.finished(user, generation.id);

    expect(detail.status).toBe("succeeded");
    const [filled] = (await query<{ revision: number; data: string }>("SELECT revision, data FROM artifacts WHERE id = $1", [food?.id])).rows;
    // Nasceu na revisao 1 e a geracao a subiu para 2 (o alimento lido antes pode ja ser o preenchido: nao se compara com ele).
    expect(filled?.revision).toBe(2);
    expect(JSON.parse(filled?.data ?? "{}")).toMatchObject({
      generation: { status: "completed" },
      nutritionSource: "model-estimate",
      totals: { totalCaloriesKcal: 200 },
      recipe: { steps: ["Cozinhe."] },
    });
    expect((await updatesOfType(user, generation.id, "entity.touched")).map((data) => (data as { id: string }).id)).toEqual([food?.id]);
  });
});

describe("geracao de nutrientes pelo caminho de producao do modelo", () => {
  test("a descricao vira itens e receita no alimento pendente, assinado pelo modelo que calculou", async () => {
    const user = "food-user-1";
    const food = await artifacts.save(
      Artifact.create({ userId: user, type: "food", name: "Almoço", data: pendingFoodData("alimento-http-arroz 1") }),
    );
    const run = await accept(user, "food-generation", {
      artifactId: food.id,
      expectedRevision: food.revision,
      name: food.name,
      description: "alimento-http-arroz 1",
    });
    await seam.startWorker({ http: true });

    const detail = await seam.finished(user, run.id);

    expect(detail.status).toBe("succeeded");
    const [row] = (await query<{ data: string; model: string }>("SELECT data, model FROM artifacts WHERE id = $1", [food.id])).rows;
    expect(JSON.parse(row?.data ?? "{}")).toMatchObject({ generation: { status: "completed" }, totals: { totalCaloriesKcal: 130 } });
    expect(JSON.parse(row?.model ?? "{}")).toEqual({ provider: "openrouter", model: AGENT_MODEL });
  });
});

/** Segura a primeira transacao do `app.db` do worker A: `after` para logo depois da escrita, antes de a execucao registrar o resto. */
function heldDatabase(real: SqliteDatabase) {
  let reachedResolve!: () => void;
  const reached = new Promise<void>((resolve) => (reachedResolve = resolve));
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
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
  test("o worker cai depois de gravar a tarefa: o que assume retoma pelo voice.parsed, sem chamar o modelo de novo, e a tarefa continua uma so", async () => {
    const user = "voice-crash-1";
    const resolved = await createFauxModel();
    resolved.faux.setResponses([
      resolved.ai.fauxAssistantMessage(
        JSON.stringify({
          type: "common", routineName: "Pagar a conta", foodInputText: "", sleepHours: null, sleepScore: null, workoutKind: "free",
          workoutDurationMinutes: null, workoutCalories: null, workoutDistanceKm: null, startTimeOfDay: "", startOffsetMinutes: null,
          durationMinutes: null, endTimeOfDay: "", placeName: "",
        }),
      ),
    ]);
    const run = await accept(user, "voice", { transcript: "paguei a conta" });
    const heldDb = openUpToDateAppDatabase(seam.appDb.path);
    const held = heldDatabase(heldDb);
    const workerA = await seam.startWorker({ resolved, appDatabase: held.database });
    await held.reached;
    expect(await taskRows(run.id)).toHaveLength(1);
    workerA.crash();

    // O segundo worker nao tem resposta nenhuma: se chamasse o modelo, a execucao falharia.
    resolved.faux.setResponses([]);
    await seam.startWorker({ resolved });
    const detail = await seam.finished(user, run.id);

    expect(detail.status).toBe("succeeded");
    expect(detail.tasks.map((task) => task.name)).toEqual(["Pagar a conta"]);
    expect(await taskRows(run.id)).toHaveLength(1);
    expect(await updatesOfType(user, run.id, "voice.parsed")).toHaveLength(1);
    expect(await updatesOfType(user, run.id, "entity.touched")).toHaveLength(1);
    // A queda aparece no log (o lease venceu) depois do comando, e so uma chamada ao modelo foi cobrada.
    const types = await typesOf(user, run.id);
    expect(types.indexOf("job.lease_expired")).toBeGreaterThan(types.indexOf("voice.parsed"));
    expect(types.filter((type) => type === "usage")).toHaveLength(1);
    held.release();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await taskRows(run.id)).toHaveLength(1);
    heldDb.close();
  });
});

describe("cancelar", () => {
  test("uma fala cancelada enquanto o modelo responde nao grava tarefa e a execucao termina cancelada", async () => {
    const user = "voice-cancel-1";
    // Um modelo lento: a execucao fica `running` tempo de sobra, no meio da resposta.
    const resolved = await createFauxModel({ tokensPerSecond: 8 });
    resolved.faux.setResponses([resolved.ai.fauxAssistantMessage(`{"type":"common","routineName":"${"palavra ".repeat(200)}"}`)]);
    const run = await accept(user, "voice", { transcript: "comecei a estudar" });
    await seam.startWorker({ resolved });
    await until(async () => (await call<RunDto>(user, "GET", `/api/agent-runs/${run.id}`)).json.status === "running", 15_000, "a execucao rodar");

    const cancel = await call<{ outcome: string; maxLatencyMs: number }>(user, "POST", `/api/agent-runs/${run.id}/cancel`);
    expect(cancel.json.outcome).toBe("requested");
    const detail = await seam.finished(user, run.id);

    expect(detail.status).toBe("cancelled");
    expect(await taskRows(run.id)).toHaveLength(0);
    expect((await seam.readStream(user, run.id)).frames.at(-1)?.update).toMatchObject({ type: "run.finished", data: { status: "cancelled" } });
  });

  test("o cancelamento da geracao de nutrientes fecha o alimento como falho, e nao pendente para sempre", async () => {
    const user = "food-cancel-1";
    const food = await artifacts.save(Artifact.create({ userId: user, type: "food", name: "Jantar", data: pendingFoodData("macarrao") }));
    const resolved = await createFauxModel({ tokensPerSecond: 8 });
    resolved.faux.setResponses([resolved.ai.fauxAssistantMessage(`{"items":[],"recipe":{"steps":["${"passo ".repeat(200)}"]}}`)]);
    const run = await accept(user, "food-generation", { artifactId: food.id, expectedRevision: food.revision, name: food.name, description: "macarrao" });
    await seam.startWorker({ resolved });
    await until(async () => (await call<RunDto>(user, "GET", `/api/agent-runs/${run.id}`)).json.status === "running", 15_000, "a execucao rodar");

    // A API recusa cancelar a geracao (409: apague o artefato); o que o worker cumpre e o pedido de cancelamento do job.
    expect((await call(user, "POST", `/api/agent-runs/${run.id}/cancel`)).status).toBe(409);
    expect(await agents.jobs.requestCancel(run.id, user)).toBe("requested");
    const detail: DetailDto = await seam.finished(user, run.id);

    expect(detail.status).toBe("cancelled");
    const [row] = (await query<{ data: string }>("SELECT data FROM artifacts WHERE id = $1", [food.id])).rows;
    expect(JSON.parse(row?.data ?? "{}")).toMatchObject({ generation: { status: "failed" } });
  });
});
