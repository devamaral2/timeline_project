import { expect, test } from "vitest";
import type { RequestDto } from "@repo/contracts";
import type { CompatConversation } from "../../api-core/requests/compat";
import type { RequestTarget } from "../../api-core/requests/request-targets";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { createFastifyInstance, registerApiRoutes } from "../../server/route-registrar";
import { setConversationSkipReviewRoute } from "./set-conversation-skip-review.route";
import { SetConversationSkipReviewUseCase } from "./set-conversation-skip-review.usecase";

const KEY = "gateway-key-with-at-least-32-characters";
const session = { "x-auth-gateway-key": KEY, "x-auth-user-id": "auth-user-1" };

/** A conversa `c1` do usuario, terminada, no `agents.db`; `run1` e uma execucao avulsa (nao e conversa). */
function setup(status: RequestDto["status"] = "completed") {
  const writes: { threadId: string; situation: unknown }[] = [];
  const targets = {
    resolve: async (userId: string, id: string): Promise<RequestTarget | undefined> => {
      if (userId !== "auth-user-1") return undefined;
      if (id === "c1") return { kind: "conversation", conversation: { id: "c1", kind: "chat" } as CompatConversation };
      if (id === "run1") return { kind: "run", run: { id: "run1", threadId: "thread-of-run1" } as never };
      return undefined;
    },
  };
  const threads = {
    writeSituation: async (_userId: string, threadId: string, situation: unknown) => {
      writes.push({ threadId, situation });
      return {} as never;
    },
  };
  const useCase = new SetConversationSkipReviewUseCase(targets, threads, { view: async () => ({ status }) as RequestDto });
  const app = createFastifyInstance();
  registerApiRoutes(app, [setConversationSkipReviewRoute(useCase)], {
    authInternalServiceKey: KEY,
    idempotencyStore: new InMemoryIdempotencyStore(),
  });
  return { app, writes };
}

async function put(app: ReturnType<typeof setup>["app"], id: string, body: unknown) {
  const response = await app.inject({ method: "PUT", url: `/api/requests/${id}/skip-review`, headers: session, payload: body as string });
  return { status: response.statusCode, body: response.body ? JSON.parse(response.body) : undefined };
}

test("PUT /api/requests/:requestId/skip-review desliga a opção e põe a conversa para revisar", async () => {
  const { app, writes } = setup();

  const result = await put(app, "c1", { skipReview: false });

  expect(result).toEqual({
    status: 200,
    body: { skipReview: false, bookmarked: false, choice: "to_review", situation: "to_review", message: "A conversa está para revisão: Revisada e Guardada ficaram desligadas." },
  });
  expect(writes).toEqual([{ threadId: "c1", situation: "awaiting_review" }]);
  await app.close();
});

test("PUT /api/requests/:requestId/skip-review aceita a escolha das três situações: guardar, revisar e desligar os dois", async () => {
  const { app, writes } = setup();

  expect(await put(app, "c1", { choice: "bookmarked" })).toMatchObject({ status: 200, body: { skipReview: false, bookmarked: true, choice: "bookmarked", situation: "bookmarked" } });
  expect(await put(app, "c1", { choice: "reviewed" })).toMatchObject({ status: 200, body: { skipReview: true, bookmarked: false, situation: "reviewed" } });
  expect(await put(app, "c1", { skipReview: true })).toMatchObject({ status: 200, body: { choice: "reviewed" } });
  expect(await put(app, "c1", { choice: "to_review" })).toMatchObject({ status: 200, body: { skipReview: false, bookmarked: false, situation: "to_review" } });
  // A escolha vira a situacao da thread: Guardada reserva, Revisada finaliza (a thread nao tem mais "sem situacao") e Para revisar espera revisao.
  expect(writes.map((write) => write.situation)).toEqual(["reserved", "finished", "finished", "awaiting_review"]);
  await app.close();
});

test("com um turno aberto a thread ja recebe a decisao, e a resposta nao traz a situacao do turno", async () => {
  const { app, writes } = setup("running");

  const result = await put(app, "c1", { choice: "bookmarked" });

  expect(result.body).not.toHaveProperty("situation");
  expect(writes).toEqual([{ threadId: "c1", situation: "reserved" }]);
  await app.close();
});

test("o pedido avulso (voz, edicao) decide a thread dele, e o que nao existe e 404", async () => {
  const { app, writes } = setup();

  expect((await put(app, "run1", { choice: "bookmarked" })).status).toBe(200);
  expect(writes).toEqual([{ threadId: "thread-of-run1", situation: "reserved" }]);
  expect((await put(app, "nao-existe", { skipReview: false })).status).toBe(404);
  await app.close();
});

test("corpo inválido é 400", async () => {
  const { app } = setup();

  expect((await put(app, "c1", {})).status).toBe(400);
  expect((await put(app, "c1", { skipReview: "no" })).status).toBe(400);
  expect((await put(app, "c1", { skipReview: false, extra: 1 })).status).toBe(400);
  expect((await put(app, "c1", { choice: "done" })).status).toBe(400);
  expect((await put(app, "c1", { choice: "bookmarked", skipReview: false })).status).toBe(400);
  await app.close();
});
