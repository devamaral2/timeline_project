import { expect, test } from "vitest";
import { projectFixture } from "../../api-core/projects/testing/project-fixture";
import type { CompatConversation } from "../../api-core/requests/compat";
import type { RequestTarget } from "../../api-core/requests/request-targets";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { createFastifyInstance, registerApiRoutes } from "../../server/route-registrar";
import { setConversationProjectRoute } from "./set-conversation-project.route";
import { SetConversationProjectUseCase } from "./set-conversation-project.usecase";

const KEY = "gateway-key-with-at-least-32-characters";
const session = { "x-auth-gateway-key": KEY, "x-auth-user-id": "auth-user-1" };
const CASA = projectFixture("p2", "Casa");
const CATALOG = [projectFixture("p1", "diario", true), CASA];

/** A conversa `c1` do usuario no `agents.db` e a execucao avulsa `run1` (que nao e conversa, entao nao tem projeto). */
const conversation = { id: "c1", kind: "chat" } as CompatConversation;
const targets = {
  resolve: async (userId: string, id: string): Promise<RequestTarget | undefined> => {
    if (userId !== "auth-user-1") return undefined;
    if (id === "c1") return { kind: "conversation", conversation };
    if (id === "run1") return { kind: "run", run: { id: "run1" } as never };
    return undefined;
  },
};

function setup() {
  const projectOf = new Map<string, string>();
  const runtime = {
    updateConversation: async (_userId: string, id: string, update: { projectId?: string | null }) => {
      projectOf.set(id, update.projectId ?? "");
      return true;
    },
  };
  const store = { projectOf: (id: string) => projectOf.get(id) };
  const useCase = new SetConversationProjectUseCase(targets, runtime, { list: async () => CATALOG });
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
    body: { moved: true, project: CASA, message: "A conversa está no projeto Casa." },
  });
  expect(store.projectOf("c1")).toBe("p2");
  await app.close();
});

test("um projeto que nao existe e 200 sem mudar nada, com a lista dos que existem", async () => {
  const { app, store } = setup();

  const result = await put(app, "c1", { project: "Trabalho" });

  expect(result.status).toBe(200);
  expect(result.body).toMatchObject({ moved: false, projects: CATALOG });
  expect(store.projectOf("c1")).toBeUndefined();
  await app.close();
});

test("corpo invalido e 400 e a conversa que nao existe e 404", async () => {
  const { app } = setup();

  expect((await put(app, "c1", {})).status).toBe(400);
  expect((await put(app, "c1", { project: "" })).status).toBe(400);
  expect((await put(app, "c1", { project: "Casa", extra: 1 })).status).toBe(400);
  expect((await put(app, "nao-existe", { project: "Casa" })).status).toBe(404);
  expect((await put(app, "run1", { project: "Casa" })).status).toBe(404);
  await app.close();
});
