import { expect, test } from "vitest";
import { InMemoryRequestStore } from "../../api-core/requests/testing/in-memory-request-store";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { createFastifyInstance, registerApiRoutes } from "../../server/route-registrar";
import { setConversationSkipReviewRoute } from "./set-conversation-skip-review.route";
import { SetConversationSkipReviewUseCase } from "./set-conversation-skip-review.usecase";

const KEY = "gateway-key-with-at-least-32-characters";
const session = { "x-auth-gateway-key": KEY, "x-auth-user-id": "auth-user-1" };

function setup() {
  const store = new InMemoryRequestStore();
  store.seed({ id: "c1", prompt: "oi", kind: "chat", userId: "auth-user-1", status: "completed", situation: "reviewed" });
  const app = createFastifyInstance();
  registerApiRoutes(app, [setConversationSkipReviewRoute(new SetConversationSkipReviewUseCase(store))], {
    authInternalServiceKey: KEY,
    idempotencyStore: new InMemoryIdempotencyStore(),
  });
  return { app, store };
}

async function put(app: ReturnType<typeof setup>["app"], id: string, body: unknown) {
  const response = await app.inject({ method: "PUT", url: `/api/requests/${id}/skip-review`, headers: session, payload: body as string });
  return { status: response.statusCode, body: response.body ? JSON.parse(response.body) : undefined };
}

test("PUT /api/requests/:requestId/skip-review desliga a opção e põe a conversa para revisar", async () => {
  const { app, store } = setup();

  const result = await put(app, "c1", { skipReview: false });

  expect(result).toEqual({
    status: 200,
    body: { skipReview: false, bookmarked: false, choice: "to_review", situation: "to_review", message: "A conversa está para revisão: Revisada e Guardada ficaram desligadas." },
  });
  expect(store.require("c1")).toMatchObject({ skipReview: false, situation: "to_review" });
  await app.close();
});

test("PUT /api/requests/:requestId/skip-review aceita a escolha das três situações: guardar, revisar e desligar os dois", async () => {
  const { app, store } = setup();

  expect(await put(app, "c1", { choice: "bookmarked" })).toMatchObject({ status: 200, body: { skipReview: false, bookmarked: true, choice: "bookmarked", situation: "bookmarked" } });
  expect(store.require("c1")).toMatchObject({ skipReview: false, bookmarked: true, situation: "bookmarked" });
  expect(await put(app, "c1", { choice: "reviewed" })).toMatchObject({ status: 200, body: { skipReview: true, bookmarked: false, situation: "reviewed" } });
  expect(await put(app, "c1", { skipReview: true })).toMatchObject({ status: 200, body: { choice: "reviewed" } });
  expect(await put(app, "c1", { choice: "to_review" })).toMatchObject({ status: 200, body: { skipReview: false, bookmarked: false, situation: "to_review" } });
  await app.close();
});

test("corpo inválido é 400 e a conversa que não existe é 404", async () => {
  const { app } = setup();

  expect((await put(app, "c1", {})).status).toBe(400);
  expect((await put(app, "c1", { skipReview: "no" })).status).toBe(400);
  expect((await put(app, "c1", { skipReview: false, extra: 1 })).status).toBe(400);
  expect((await put(app, "c1", { choice: "done" })).status).toBe(400);
  expect((await put(app, "c1", { choice: "bookmarked", skipReview: false })).status).toBe(400);
  expect((await put(app, "nao-existe", { skipReview: false })).status).toBe(404);
  await app.close();
});
