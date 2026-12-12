import { afterEach, beforeEach, expect, test } from "vitest";
import { GATEWAY_KEY, StandaloneCreationKit, asUser } from "../../api-core/requests/testing/standalone-creation-kit";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { createFastifyInstance, registerApiRoutes } from "../../server/route-registrar";
import { startVoiceRequestAgentsRoute } from "./start-voice-request.on-agents";
import { startVoiceRequestOperation, startVoiceRequestRoute } from "./start-voice-request.route";

/** `POST /api/requests/voice` sobre o agents.db: o mesmo corpo e a mesma resposta da rota antiga, a execucao `voice` no lugar do pedido antigo. */
let kit: StandaloneCreationKit;

function setup() {
  const app = createFastifyInstance();
  registerApiRoutes(app, [startVoiceRequestAgentsRoute(kit.starts)], { authInternalServiceKey: GATEWAY_KEY, idempotencyStore: new InMemoryIdempotencyStore() });
  return app;
}

async function post(app: ReturnType<typeof setup>, payload: unknown, user = "owner-1") {
  const response = await app.inject({ method: "POST", url: "/api/requests/voice", headers: asUser(user), payload: payload as string });
  return { status: response.statusCode, body: response.body ? JSON.parse(response.body) : undefined };
}

beforeEach(() => {
  kit = new StandaloneCreationKit();
});
afterEach(() => kit.close());

test("a operacao e a da rota antiga: o documento da API nao muda", () => {
  const { method, path, status, authentication } = startVoiceRequestAgentsRoute(kit.starts);
  expect({ method, path, status, authentication }).toEqual(startVoiceRequestOperation);
  expect(startVoiceRequestRoute({} as never).path).toBe(path);
});

test("responde 202 com o requestId da execucao voice, que espera o worker", async () => {
  const app = setup();

  const response = await post(app, { transcript: "comecei a estudar" });

  expect(response.status).toBe(202);
  expect(Object.keys(response.body)).toEqual(["requestId"]);
  expect(await kit.store.runs.get(response.body.requestId)).toMatchObject({ kind: "voice", status: "queued", userId: "owner-1", payload: { transcript: "comecei a estudar" } });
  await app.close();
});

test("reenviar o clientMessageId devolve o mesmo pedido; outro usuario com a mesma chave abre o seu", async () => {
  const app = setup();
  const first = await post(app, { transcript: "a", clientMessageId: "v-1" });
  const retry = await post(app, { transcript: "a", clientMessageId: "v-1" });
  const other = await post(app, { transcript: "a", clientMessageId: "v-1" }, "other");

  expect([first.status, retry.status, other.status]).toEqual([202, 202, 202]);
  expect(retry.body).toEqual(first.body);
  expect(other.body).not.toEqual(first.body);
  expect(await kit.store.runs.list("owner-1", {})).toHaveLength(1);
  await app.close();
});

test.each([
  ["fala vazia", { transcript: "   " }],
  ["sem fala", {}],
  ["fala grande demais", { transcript: "x".repeat(1001) }],
  ["clientMessageId invalido", { transcript: "a", clientMessageId: "com espaco" }],
])("recusa %s com 400 e nada entra", async (_label, payload) => {
  const app = setup();

  expect((await post(app, payload)).status).toBe(400);
  expect(await kit.store.runs.list("owner-1", {})).toHaveLength(0);
  await app.close();
});
