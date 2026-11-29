import { expect, test } from "vitest";
import type { ProjectRef } from "../../domain";
import { InMemoryRequestStore } from "../../api-core/requests/testing/in-memory-request-store";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { createFastifyInstance, registerApiRoutes } from "../../server/route-registrar";
import { setConversationProjectRoute } from "./set-conversation-project.route";
import { SetConversationProjectUseCase } from "./set-conversation-project.usecase";

const KEY = "gateway-key-with-at-least-32-characters";
const session = { "x-auth-gateway-key": KEY, "x-auth-user-id": "auth-user-1" };
const CATALOG: ProjectRef[] = [{ id: "p1", name: "diario", personal: true }, { id: "p2", name: "Casa", personal: false }];

function setup() {
  const store = new InMemoryRequestStore();
  store.seed({ id: "c1", prompt: "oi", kind: "chat", userId: "auth-user-1", status: "completed" });
  const useCase = new SetConversationProjectUseCase(store, { list: async () => CATALOG });
  const app = createFastifyInstance();
  registerApiRoutes(app, [setConversationProjectRoute(useCase)], {
    authInternalServiceKey: KEY,
    idempotencyStore: new InMemoryIdempotencyStore(),
  });
  return { app, store };
}

async function put(app: ReturnType<typeof setup>["app"], id: string, body: unknown) {
  const response = await app.inject({ method: "PUT", url: `/api/requests/${id}/project`, headers: session, payload: body as string });
  return { status: response.statusCode, body: response.body ? JSON.parse(response.body) : undefined };
}

test("PUT /api/requests/:requestId/project grava o projeto e diz qual ficou", async () => {
  const { app, store } = setup();

  const result = await put(app, "c1", { project: "casa" });

  expect(result).toEqual({
    status: 200,
    body: { moved: true, project: { id: "p2", name: "Casa", personal: false }, message: "A conversa está no projeto Casa." },
  });
  expect(store.require("c1").project.name).toBe("Casa");
  await app.close();
});

test("um projeto que nao existe e 200 sem mudar nada, com a lista dos que existem", async () => {
  const { app, store } = setup();

  const result = await put(app, "c1", { project: "Trabalho" });

  expect(result.status).toBe(200);
  expect(result.body).toMatchObject({ moved: false, projects: CATALOG });
  expect(store.require("c1").project.personal).toBe(true);
  await app.close();
});

test("corpo invalido e 400 e a conversa que nao existe e 404", async () => {
  const { app } = setup();

  expect((await put(app, "c1", {})).status).toBe(400);
  expect((await put(app, "c1", { project: "" })).status).toBe(400);
  expect((await put(app, "c1", { project: "Casa", extra: 1 })).status).toBe(400);
  expect((await put(app, "nao-existe", { project: "Casa" })).status).toBe(404);
  await app.close();
});
