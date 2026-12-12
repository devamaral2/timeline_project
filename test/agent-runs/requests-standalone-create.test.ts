import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AgentsStore, openUpToDateAgentsDatabase } from "@repo/agents/store";
import { createFauxModel } from "@repo/agents/testing";
import type { RequestDto } from "@repo/contracts";
import { requestSchema } from "@repo/contracts/schemas";
import { Artifact, Task } from "@repo/domain";
import { openUpToDateAppDatabase, SqliteArtifactRepository, SqliteTaskRepository } from "@repo/domain/persistence";
import { pendingFoodData } from "@repo/domain/testing";
import type { SqliteDatabase } from "@repo/sqlite";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { AgentsStoreRuntimeClient } from "../../apps/api/src/infrastructure/agents/agents-store.runtime-client";
import { pendingFoodOf, startFoodGenerationRun } from "../../apps/api/src/api-core/requests/food-generation-trigger";
import { type ApiWorkerSeam, startApiWorkerSeam, startHttpModelMock, until } from "../integration/api-worker-seam";

/**
 * A criacao das execucoes avulsas dos pedidos de ponta a ponta na costura API + worker (S21, spec #346): `POST /api/requests/edit`,
 * `/voice`, `/api/ai/config/edit-request` e o gatilho do alimento criam a execucao no `agents.db`, o worker (handlers de producao)
 * a roda, e o resultado aparece em `GET /api/requests/:id` no contrato dos clientes. A API sobe com `requestCreation: "agents"`,
 * o que a S22b vira por padrao. O dono e a pasta das skills sao os da API de teste (`AGENT_CONFIG_OWNER_USER_ID`, `AGENT_FILES_DIR`).
 */
let seam: ApiWorkerSeam;
let agents: AgentsStore;
let appDatabase: SqliteDatabase;
let tasks: SqliteTaskRepository;
let artifacts: SqliteArtifactRepository;
let stopMock: () => void;
const OWNER = "seam-owner";
const DONE = ["completed", "failed", "cancelled", "interrupted"];

beforeAll(async () => {
  stopMock = startHttpModelMock();
  seam = await startApiWorkerSeam({ requestCreation: "agents" });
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
  stopMock?.();
});

const call = <T = unknown>(userId: string, method: string, path: string, body?: unknown) => seam.call<T>(userId, method, path, body);
const get = (user: string, id: string) => call<RequestDto>(user, "GET", `/api/requests/${id}`);
const post = <T = unknown>(user: string, path: string, body: unknown) => call<T>(user, "POST", path, body);

/** Todo `RequestDto` passa pelo `requestSchema` estrito: o contrato dos clientes (e dos fixtures do Android). */
const contract = (dto: RequestDto): RequestDto => {
  expect(requestSchema.parse(dto)).toEqual(dto);
  return dto;
};

/** Espera o pedido chegar a um estado final pela leitura `GET /api/requests/:id`, a que o cliente acompanha. */
async function settled(user: string, id: string, timeoutMs = 20_000): Promise<RequestDto> {
  await until(async () => DONE.includes((await get(user, id)).json.status), timeoutMs, `o fim do pedido ${id}`);
  return contract((await get(user, id)).json);
}

const edit = (user: string, entityType: string, entityId: string, text: string) =>
  post<{ requestId: string }>(user, "/api/requests/edit", { userId: user, text, entityType, entityId });

describe("POST /api/requests/voice", () => {
  test("202 com o id da execucao; o worker (modelo de producao) cria a tarefa e ela aparece em entities de GET /api/requests/:id; reenviar a chave devolve o mesmo pedido", async () => {
    const user = "voice-user-1";
    const first = await post<{ requestId: string }>(user, "/api/requests/voice", { transcript: "voz-http-tarefa 1: comecei a estudar", clientMessageId: "v-1" });
    expect(first.status).toBe(202);
    expect(Object.keys(first.json)).toEqual(["requestId"]);
    expect(contract((await get(user, first.json.requestId)).json)).toMatchObject({ kind: "request", route: "voice", status: "queued", text: "voz-http-tarefa 1: comecei a estudar" });

    const retry = await post<{ requestId: string }>(user, "/api/requests/voice", { transcript: "voz-http-tarefa 1: comecei a estudar", clientMessageId: "v-1" });
    expect(retry.json).toEqual(first.json);
    expect(await agents.runs.list(user, {})).toHaveLength(1);

    await seam.startWorker({ http: true });
    const request = await settled(user, first.json.requestId);

    expect(request).toMatchObject({ kind: "request", route: "voice", status: "completed" });
    expect(request.entities.map((entity) => [entity.kind, entity.name, entity.operation])).toEqual([["task", "Estudar pelo mock", "create"]]);
  });

  test("corpo invalido e 400 e nada entra", async () => {
    const user = "voice-user-2";
    for (const body of [{ transcript: "   " }, {}, { transcript: "a", clientMessageId: "com espaco" }]) {
      expect((await post(user, "/api/requests/voice", body)).status).toBe(400);
    }
    expect(await agents.runs.list(user, {})).toHaveLength(0);
  });
});

describe("POST /api/requests/edit", () => {
  const noTask = {
    name: null, kind: null, status: null, priority: null, startedAt: null, estimatedFinishAt: null, finishedAt: null,
    description: null, tags: null, location: null, subtasks: [],
  };

  test("a tarefa: 202 com o id da execucao, o worker a edita e o pedido de GET /api/requests/:id traz a tarefa em entities", async () => {
    const user = "edit-user-1";
    const task = await tasks.save(Task.create({ userId: user, name: "Pintar a sala", status: "todo" }));
    const resolved = await createFauxModel();
    resolved.faux.setResponses([resolved.ai.fauxAssistantMessage(JSON.stringify({ edits: [{ ...noTask, id: task.id, priority: "high" }] }))]);

    const accepted = await edit(user, "task", task.id, "urgente");
    expect(accepted.status).toBe(202);
    await seam.startWorker({ resolved });
    const request = await settled(user, accepted.json.requestId);

    expect(request).toMatchObject({ kind: "request", route: "steps", status: "completed", text: "urgente" });
    expect((await tasks.findById(task.id))?.priority).toBe("high");
    expect(request.entities.map((entity) => [entity.kind, entity.name, entity.operation])).toEqual([["task", "Pintar a sala", "update"]]);
  });

  test("a entidade que nao existe e a de outro usuario entram (202) e o pedido termina failed com invalid_input, como antes", async () => {
    const user = "edit-user-2";
    const foreign = await tasks.save(Task.create({ userId: "edit-user-other", name: "Dele", status: "todo" }));
    const resolved = await createFauxModel();
    resolved.faux.setResponses([]);
    const missing = await edit(user, "task", "01ARZ3NDEKTSV4RRFFQ69G5FAX", "renomeia");
    const other = await edit(user, "task", foreign.id, "renomeia");
    expect([missing.status, other.status]).toEqual([202, 202]);
    await seam.startWorker({ resolved });

    for (const id of [missing.json.requestId, other.json.requestId]) {
      expect(await settled(user, id)).toMatchObject({ status: "failed", errorCode: "invalid_input" });
    }
    expect((await tasks.findById(foreign.id))?.name).toBe("Dele");
  });

  test("o alimento que ainda calcula termina failed com conflict; a skill sem ser o dono e 403 e nada entra", async () => {
    const user = "edit-user-3";
    const food = await artifacts.save(Artifact.create({ userId: user, type: "food", name: "Almoço", data: pendingFoodData("arroz") }));
    const accepted = await edit(user, "food_artifact", food.id, "troque");
    expect(accepted.status).toBe(202);
    await seam.startWorker({ resolved: await createFauxModel() });
    expect(await settled(user, accepted.json.requestId)).toMatchObject({ status: "failed", errorCode: "conflict" });

    const before = (await agents.runs.list(user, {})).length;
    expect((await edit(user, "skill_artifact", "qualquer-id", "seja mais curto")).status).toBe(403);
    expect(await agents.runs.list(user, {})).toHaveLength(before);
  });

  test("userId do corpo diferente do usuario e 403; corpo invalido e 400", async () => {
    const user = "edit-user-4";
    expect((await post(user, "/api/requests/edit", { userId: "outro", text: "x", entityType: "task", entityId: "a" })).status).toBe(403);
    expect((await post(user, "/api/requests/edit", { userId: user, text: "x", entityType: "recurrence", entityId: "a" })).status).toBe(400);
    expect(await agents.runs.list(user, {})).toHaveLength(0);
  });
});

let counter = 0;
const skillText = (name: string, rule: string) => `---\nname: ${name}\ndescription: Skill ${name}\n---\n# ${name}\n${rule}\n`;

/** Uma skill nova na pasta, e espera a API le-la e criar o artefato que aponta para ela (o reconciliador). */
async function newSkill() {
  counter += 1;
  const name = `skill-create-${counter}-${Date.now()}`;
  const path = `hermes/skills/${name}/SKILL.md`;
  const text = skillText(name, "Sirva sempre quente.");
  mkdirSync(join(seam.dir, "hermes/skills", name), { recursive: true });
  writeFileSync(join(seam.dir, path), text);
  let artifactId = "";
  await until(
    async () => {
      const rows = (await seam.appDb.query<{ id: string; data: string }>("SELECT id, data FROM artifacts WHERE user_id = $1 AND type = 'skill'", [OWNER])).rows;
      artifactId = rows.find((row) => (JSON.parse(row.data) as { path: string }).path === path)?.id ?? "";
      return artifactId !== "";
    },
    20_000,
    "a API criar o artefato da skill",
  );
  return { path, text, artifactId, next: skillText(name, "Sirva sempre quente e com leite.") };
}

async function fileEditModel(path: string, next: string, answer: string) {
  const resolved = await createFauxModel();
  const { faux, ai } = resolved;
  faux.setResponses([
    ai.fauxAssistantMessage([ai.fauxToolCall("read_agent_file", { path }, { id: "c1" })], { stopReason: "toolUse" }),
    ai.fauxAssistantMessage([ai.fauxToolCall("edit_agent_file", { path, text: next }, { id: "c2" })], { stopReason: "toolUse" }),
    ai.fauxAssistantMessage(answer),
  ]);
  return resolved;
}

describe("POST /api/ai/config/edit-request", () => {
  test("o dono: 202 com o pedido inteiro, o worker edita o arquivo com backup e GET /api/requests/:id mostra a resposta e o artefato tocado; reenviar a chave devolve o mesmo pedido", async () => {
    const skill = await newSkill();
    const body = { path: skill.path, request: "Acrescente o leite", clientMessageId: "edit-req-1" };

    const accepted = await post<RequestDto>(OWNER, "/api/ai/config/edit-request", body);
    expect(accepted.status).toBe(202);
    contract(accepted.json);
    expect(accepted.json).toMatchObject({ kind: "request", route: "steps", status: "queued", text: "Acrescente o leite" });
    const retry = await post<RequestDto>(OWNER, "/api/ai/config/edit-request", body);
    expect(retry.json.id).toBe(accepted.json.id);
    expect(await agents.runs.list(OWNER, {})).toHaveLength(1);

    await seam.startWorker({ resolved: await fileEditModel(skill.path, skill.next, "Acrescentei o leite.") });
    const request = await settled(OWNER, accepted.json.id);

    expect(request).toMatchObject({ status: "completed", message: "Acrescentei o leite." });
    expect(readFileSync(join(seam.dir, skill.path), "utf8")).toBe(skill.next);
    expect(request.entities.map((entity) => [entity.kind, entity.artifactType, entity.id, entity.operation])).toEqual([["artifact", "skill", skill.artifactId, "update"]]);
  });

  test("quem nao e o dono e 403, o arquivo que nao existe e 404 e o corpo invalido e 400; nada entra", async () => {
    const skill = await newSkill();
    const before = (await agents.runs.list(OWNER, {})).length;
    const body = { path: skill.path, request: "x", clientMessageId: "edit-req-2" };

    expect((await post("someone-else", "/api/ai/config/edit-request", body)).status).toBe(403);
    expect((await post(OWNER, "/api/ai/config/edit-request", { ...body, path: "hermes/skills/nao-existe/SKILL.md" })).status).toBe(404);
    expect((await post(OWNER, "/api/ai/config/edit-request", { ...body, request: "  " })).status).toBe(400);
    expect(await agents.runs.list(OWNER, {})).toHaveLength(before);
    expect(await agents.runs.list("someone-else", {})).toHaveLength(0);
  });

  test("a edicao pela tela de detalhe (POST /api/requests/edit com a skill) tambem vira a agent-file-edit do dono", async () => {
    const skill = await newSkill();
    const accepted = await edit(OWNER, "skill_artifact", skill.artifactId, "Acrescente o leite");
    expect(accepted.status).toBe(202);
    expect((await agents.runs.get(accepted.json.requestId))?.kind).toBe("agent-file-edit");

    await seam.startWorker({ resolved: await fileEditModel(skill.path, skill.next, "Feito.") });
    const request = await settled(OWNER, accepted.json.requestId);

    expect(request).toMatchObject({ status: "completed", message: "Feito." });
    expect(readFileSync(join(seam.dir, skill.path), "utf8")).toBe(skill.next);
  });

  test("a skill que o artefato nao aponta mais (arquivo fora da pasta) entra como edicao de entidade e termina failed com invalid_input", async () => {
    const skill = await newSkill();
    const [row] = (await seam.appDb.query<{ data: string }>("SELECT data FROM artifacts WHERE id = $1", [skill.artifactId])).rows;
    await seam.appDb.query("UPDATE artifacts SET data = $1 WHERE id = $2", [JSON.stringify({ ...JSON.parse(row?.data ?? "{}"), path: "hermes/skills/sumiu/SKILL.md" }), skill.artifactId]);

    const accepted = await edit(OWNER, "skill_artifact", skill.artifactId, "Acrescente o leite");
    expect(accepted.status).toBe(202);
    await seam.startWorker({ resolved: await createFauxModel() });

    expect(await settled(OWNER, accepted.json.requestId)).toMatchObject({ status: "failed", errorCode: "invalid_input" });
  });
});

describe("a geracao dos nutrientes (food-generation)", () => {
  const trigger = (food: Artifact) => startFoodGenerationRun(new AgentsStoreRuntimeClient(agents), pendingFoodOf(food) ?? (() => { throw new Error("pendente") })());

  test("o gatilho abre a execucao depois da gravacao, o worker preenche o alimento e GET /api/requests/:id mostra o pedido de alimento com o artefato", async () => {
    const user = "food-user-1";
    const food = await artifacts.save(Artifact.create({ userId: user, type: "food", name: "Almoço", data: pendingFoodData("alimento-http-arroz 1") }));
    const runId = await trigger(food);
    expect(await trigger(food)).toBe(runId);
    expect(contract((await get(user, runId)).json)).toMatchObject({ kind: "request", route: "food", status: "queued", text: "Almoço" });

    await seam.startWorker({ http: true });
    const request = await settled(user, runId);

    expect(request).toMatchObject({ route: "food", status: "completed" });
    expect(request.entities.map((entity) => [entity.kind, entity.artifactType, entity.id, entity.operation])).toEqual([["artifact", "food", food.id, "update"]]);
    const [row] = (await seam.appDb.query<{ data: string }>("SELECT data FROM artifacts WHERE id = $1", [food.id])).rows;
    expect(JSON.parse(row?.data ?? "{}")).toMatchObject({ generation: { status: "completed" }, totals: { totalCaloriesKcal: 130 } });
    expect(await agents.runs.list(user, {})).toHaveLength(1);
  });

  test("cancelar o pedido de alimento e 409 (apague o alimento), na fila e rodando, e a execucao nao recebe pedido de cancelamento", async () => {
    const user = "food-user-2";
    const food = await artifacts.save(Artifact.create({ userId: user, type: "food", name: "Jantar", data: pendingFoodData("alimento-http-arroz 2") }));
    const runId = await trigger(food);

    // Na fila: nenhum worker pegou a execucao.
    const queued = await post<{ error: string }>(user, `/api/requests/${runId}/cancel`, {});
    expect(queued.status).toBe(409);
    expect(queued.json.error).toBe("Delete the food artifact to stop its generation");
    expect((await agents.runs.get(runId))?.status).toBe("queued");
    expect((await agents.jobs.forRun(runId))?.cancelRequested).toBeFalsy();

    // Rodando: um modelo lento segura a execucao no meio.
    const slow = await createFauxModel({ tokensPerSecond: 8 });
    slow.faux.setResponses([slow.ai.fauxAssistantMessage(`{"items":[],"recipe":{"steps":["${"passo ".repeat(200)}"]}}`)]);
    await seam.startWorker({ resolved: slow });
    await until(async () => (await agents.runs.get(runId))?.status === "running", 15_000, "a execucao rodar");
    const running = await post(user, `/api/requests/${runId}/cancel`, {});
    expect(running.status).toBe(409);
    expect((await agents.jobs.forRun(runId))?.cancelRequested).toBeFalsy();
    expect((await get(user, runId)).json.status).toBe("running");
  });

  test("o pedido de outro usuario e 404 e o alimento de outro usuario nao e tocado pelo cancelamento", async () => {
    const food = await artifacts.save(Artifact.create({ userId: "food-user-3", type: "food", name: "Ceia", data: pendingFoodData("alimento-http-arroz 3") }));
    const runId = await trigger(food);

    expect((await post("intruso", `/api/requests/${runId}/cancel`, {})).status).toBe(404);
    expect((await agents.runs.get(runId))?.status).toBe("queued");
  });
});
