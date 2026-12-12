import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { GATEWAY_KEY, KNOWN_FILE, StandaloneCreationKit, WORK, asUser } from "../../api-core/requests/testing/standalone-creation-kit";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { createFastifyInstance, registerApiRoutes } from "../../server/route-registrar";
import { startEditRequestAgentsRoute } from "./start-edit-request.on-agents";
import { startEditRequestOperation, startEditRequestRoute } from "./start-edit-request.route";

/** `POST /api/requests/edit` sobre o agents.db: as mesmas regras de entrada da rota antiga, a execucao no lugar do pedido antigo. */
let kit: StandaloneCreationKit;
const body = { userId: "owner-1", text: "mude para 19h", entityType: "task", entityId: "t1" };

function setup() {
  const app = createFastifyInstance();
  registerApiRoutes(app, [startEditRequestAgentsRoute(kit.starts)], { authInternalServiceKey: GATEWAY_KEY, idempotencyStore: new InMemoryIdempotencyStore() });
  return app;
}

async function post(app: ReturnType<typeof setup>, payload: unknown, user = "owner-1") {
  const response = await app.inject({ method: "POST", url: "/api/requests/edit", headers: asUser(user), payload: payload as string });
  return { status: response.statusCode, body: response.body ? JSON.parse(response.body) : undefined };
}

beforeEach(() => {
  kit = new StandaloneCreationKit();
  kit.tasks.set("t1", { id: "t1", userId: "owner-1", projectId: WORK.id });
});
afterEach(() => {
  vi.unstubAllEnvs();
  kit.close();
});

test("a operacao e a da rota antiga: o documento da API nao muda", () => {
  const { method, path, status, authentication } = startEditRequestAgentsRoute(kit.starts);
  expect({ method, path, status, authentication }).toEqual(startEditRequestOperation);
  expect(startEditRequestRoute({} as never).path).toBe(path);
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

test.each(["skill_artifact", "agent_artifact"])("o alvo %s e so do dono: 403 para os demais, e do dono vira agent-file-edit", async (entityType) => {
  vi.stubEnv("AGENT_CONFIG_OWNER_USER_ID", "owner-1");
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

test("aceita o modelo que o campo mostra, quando o provedor esta ligado e o modelo e da lista dele", async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "sk-test");
  const app = setup();
  const model = { provider: "anthropic", model: "claude-haiku-5-5", effort: "low" };

  const response = await post(app, { ...body, model });

  expect(response.status).toBe(202);
  expect((await kit.store.runs.get(response.body.requestId))?.payload).toMatchObject({ model });
  await app.close();
});

test.each([
  ["de um provedor sem chave", { provider: "openai", model: "gpt-6.2-sol", effort: "low" }, { ANTHROPIC_API_KEY: "sk-test", OPENAI_API_KEY: "" }],
  ["fora da lista do provedor", { provider: "anthropic", model: "claude-3", effort: "low" }, { ANTHROPIC_API_KEY: "sk-test" }],
  ["com esforco desconhecido", { provider: "anthropic", model: "claude-haiku-5-5", effort: "extremo" }, { ANTHROPIC_API_KEY: "sk-test" }],
])("recusa o modelo %s com 400", async (_label, model, env) => {
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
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
