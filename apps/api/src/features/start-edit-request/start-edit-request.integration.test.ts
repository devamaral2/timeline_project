import { afterEach, beforeEach, expect, test } from "vitest";
import { KNOWN_FILE, StandaloneCreationKit, WORK, asAdmin, asUser } from "../../api-core/requests/testing/standalone-creation-kit";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { createFastifyInstance } from "../../server/route-registrar";
import { registerApiRoutes } from "../../testing/auth-badges";
import { startEditRequestRoute } from "./start-edit-request.route";

/** `POST /api/requests/edit` sobre o agents.db: as mesmas regras de entrada de antes da #352, a execucao no lugar do pedido antigo. */
let kit: StandaloneCreationKit;
const CATALOG = [
  { id: "anthropic", name: "Anthropic", models: [{ id: "claude-haiku-5-5", name: "Haiku" }] },
  { id: "openai", name: "OpenAI", models: [{ id: "gpt-6.2-sol", name: "Sol" }] },
];
const route = () => startEditRequestRoute(kit.starts, async () => CATALOG, kit.offer);
const body = { userId: "owner-1", text: "mude para 19h", entityType: "task", entityId: "t1" };

function setup() {
  const app = createFastifyInstance();
  registerApiRoutes(app, [route()], { idempotencyStore: new InMemoryIdempotencyStore() });
  return app;
}

async function post(app: ReturnType<typeof setup>, payload: unknown, user = "owner-1") {
  // Quem se chama "owner-1" administra (#461); "other" e pessoa comum.
  const response = await app.inject({ method: "POST", url: "/api/requests/edit", headers: (user === "owner-1" ? asAdmin : asUser)(user), payload: payload as string });
  return { status: response.statusCode, body: response.body ? JSON.parse(response.body) : undefined };
}

beforeEach(() => {
  kit = new StandaloneCreationKit();
  kit.tasks.set("t1", { id: "t1", userId: "owner-1", projectId: WORK.id });
});
afterEach(() => {
  kit.close();
});

test("a operacao e a de sempre: o documento da API nao muda", () => {
  const { method, path, status, authentication } = route();
  expect({ method, path, status, authentication }).toEqual({ method: "POST", path: "/api/requests/edit", status: 202, authentication: "gateway-session" });
});

test.each(["task", "artifact", "food_artifact", "sleep_artifact", "training_artifact"])(
  "aceita o alvo %s e responde 202 com o requestId da execucao entity-edit",
  async (entityType) => {
    const app = setup();

    const response = await post(app, { ...body, entityType });

    expect(response.status).toBe(202);
    expect(Object.keys(response.body)).toEqual(["requestId"]);
    expect(await kit.store.runs.get(response.body.requestId)).toMatchObject({ kind: "entity-edit", status: "queued", payload: { text: body.text, entityType, entityId: "t1" } });
    await app.close();
  },
);

test.each(["skill_artifact", "agent_artifact"])("o alvo %s e so de quem administra: 403 para os demais, e de quem administra vira agent-file-edit", async (entityType) => {
  kit.artifacts.set("f1", { id: "f1", userId: "owner-1", type: entityType === "skill_artifact" ? "skill" : "agent", data: { path: KNOWN_FILE, missing: false } });
  kit.artifacts.set("f2", { id: "f2", userId: "other", type: entityType === "skill_artifact" ? "skill" : "agent", data: { path: KNOWN_FILE, missing: false } });
  const app = setup();

  const owner = await post(app, { ...body, entityType, entityId: "f1" });
  expect(owner.status).toBe(202);
  expect(await kit.store.runs.get(owner.body.requestId)).toMatchObject({ kind: "agent-file-edit", payload: { path: KNOWN_FILE, request: body.text } });

  const stranger = await post(app, { ...body, userId: "other", entityType, entityId: "f2" }, "other");
  expect(stranger.status).toBe(403);
  expect(await kit.store.runs.list("other", {})).toHaveLength(0);
  await app.close();
});

test("userId do corpo diferente do ator e 403", async () => {
  const app = setup();

  expect((await post(app, { ...body, userId: "other" })).status).toBe(403);
  expect(await kit.store.runs.list("owner-1", {})).toHaveLength(0);
  await app.close();
});

test("aceita o modelo do catalogo que o campo mostra, sem conferir chave: a da pessoa quem confere e o worker", async () => {
  const app = setup();
  const model = { provider: "anthropic", model: "claude-haiku-5-5", effort: "low" };

  const response = await post(app, { ...body, model });

  expect(response.status).toBe(202);
  expect((await kit.store.runs.get(response.body.requestId))?.payload).toMatchObject({ model });
  await app.close();
});

test.each([
  ["fora do catalogo", { provider: "anthropic", model: "claude-3", effort: "low" }],
  ["de um provedor que o catalogo nao tem", { provider: "azure", model: "claude-haiku-5-5", effort: "low" }],
  ["do uso gratis, que ainda nao vale na edicao", { provider: "free", model: "deepseek/deepseek-chat", effort: "low" }],
  ["com esforco desconhecido", { provider: "anthropic", model: "claude-haiku-5-5", effort: "extremo" }],
])("recusa o modelo %s com 400", async (_label, model) => {
  const app = setup();

  expect((await post(app, { ...body, model })).status).toBe(400);
  expect(await kit.store.runs.list("owner-1", {})).toHaveLength(0);
  await app.close();
});

test.each([
  ["texto vazio", { ...body, text: "   " }],
  ["tipo desconhecido", { ...body, entityType: "recurrence" }],
  ["id com caracteres invalidos", { ...body, entityId: "../x" }],
  ["sem tipo", { userId: "owner-1", text: "x", entityId: "a" }],
])("recusa %s com 400 e nada entra", async (_label, payload) => {
  const app = setup();

  expect((await post(app, payload)).status).toBe(400);
  expect(await kit.store.runs.list("owner-1", {})).toHaveLength(0);
  await app.close();
});

test("a edicao por IA segue em 4.000 caracteres: o limite do chat nao vale aqui", async () => {
  const app = setup();

  expect((await post(app, { ...body, text: "a".repeat(4000) })).status).toBe(202);
  expect((await post(app, { ...body, text: "a".repeat(4001) })).status).toBe(400);
  await app.close();
});
