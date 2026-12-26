import { requestSchema } from "@repo/contracts/schemas";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { REVOKED_OWNER_KEY, stubMachineOwner } from "../../testing/machine-owner";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { ChatCreationKit, asUser } from "../../api-core/requests/testing/chat-creation-kit";
import { createFastifyInstance } from "../../server/route-registrar";
import { registerApiRoutes } from "../../testing/auth-badges";
import { startModelRequestRoute } from "./start-model-request.route";

// O `claude` desta maquina nunca roda no teste: o Claude Code da assinatura responde como se tivesse login.
const probe = vi.hoisted(() => ({
  status: vi.fn(async () => ({ available: true, subscription: "max", models: [{ id: "default", name: "Padrão do Claude Code" }], commands: [] })),
}));
vi.mock("@repo/claude-code", async (importOriginal) => ({ ...(await importOriginal<typeof import("@repo/claude-code")>()), claudeCodeProbe: probe }));

const CATALOG = [
  { id: "anthropic", name: "Anthropic", models: [{ id: "claude-haiku-5-5", name: "Haiku" }, { id: "claude-sonnet-5-5", name: "Sonnet" }] },
  { id: "openai", name: "OpenAI", models: [{ id: "gpt-6.2-sol", name: "Sol" }] },
];
const route = () => startModelRequestRoute(kit.starts, async () => CATALOG, kit.offer);

/** `POST /api/requests/model` sobre o agents.db. */
let kit: ChatCreationKit;
const haiku = { provider: "anthropic", model: "claude-haiku-5-5", effort: "low" };
const body = { userId: "owner-1", text: "oi", clientMessageId: "m1", model: haiku };

function setup() {
  const app = createFastifyInstance();
  registerApiRoutes(app, [route()], { idempotencyStore: new InMemoryIdempotencyStore() });
  return app;
}

async function post(app: ReturnType<typeof setup>, payload: unknown, user = "owner-1") {
  const response = await app.inject({ method: "POST", url: "/api/requests/model", headers: asUser(user), payload: payload as string });
  return { status: response.statusCode, body: response.body ? JSON.parse(response.body) : undefined };
}

beforeEach(() => {
  kit = new ChatCreationKit();
  probe.status.mockClear();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  kit.close();
});

test("a operacao e a de sempre: o documento da API nao muda", () => {
  const { method, path, status, authentication } = route();
  expect({ method, path, status, authentication }).toEqual({ method: "POST", path: "/api/requests/model", status: 202, authentication: "gateway-session" });
});

test("aceita a mensagem com o modelo escolhido e responde 202 com o pedido completo no contrato dos clientes", async () => {
  const app = setup();

  const response = await post(app, body);

  expect(response.status).toBe(202);
  expect(requestSchema.parse(response.body)).toEqual(response.body);
  expect(response.body).toMatchObject({ kind: "chat", route: "model", status: "queued", model: haiku, turns: [{ text: "oi", route: "model" }] });
  expect(await kit.store.runs.list("owner-1", {})).toMatchObject([{ kind: "chat-turn", conversationId: response.body.id, payload: { text: "oi", route: "model", model: haiku } }]);
  await app.close();
});

test("reenviar o clientMessageId devolve o mesmo pedido; a mensagem com a sessao e o proximo turno e a fila e a da conversa", async () => {
  const app = setup();
  const first = await post(app, body);
  const retry = await post(app, body);
  const second = await post(app, { ...body, text: "e agora?", clientMessageId: "m2", sessionId: first.body.id });

  expect(retry.body.id).toBe(first.body.id);
  expect(retry.body.turns).toHaveLength(1);
  expect(second.body.id).toBe(first.body.id);
  expect(second.body.turns.map((turn: { text: string; status: string }) => [turn.text, turn.status])).toEqual([["oi", "queued"], ["e agora?", "queued"]]);
  // Um por vez: so o primeiro turno sai da fila.
  expect((await kit.worker().jobs.claim(["chat-turn"], 10)).map((job) => job.concurrencyKey)).toEqual([first.body.id]);
  await app.close();
});

test("com as ferramentas da agenda ligadas, cada pessoa fala com o proprio modelo, sem chave de provedor no ambiente", async () => {
  stubMachineOwner("owner-1");
  const app = setup();

  expect((await post(app, body)).status).toBe(202);
  expect((await post(app, { ...body, userId: "other" }, "other")).status).toBe(202);
  await app.close();
});

test("trocar o modelo numa conversa vale dali em diante nela", async () => {
  const app = setup();
  const first = await post(app, body);
  const sonnet = { ...haiku, model: "claude-sonnet-5-5" };

  const second = await post(app, { ...body, text: "e agora?", clientMessageId: "m2", sessionId: first.body.id, model: sonnet });

  expect(second.body.model).toEqual(sonnet);
  expect((await kit.store.conversations.get(first.body.id, "owner-1"))?.meta.model).toEqual(sonnet);
  expect((await kit.store.runs.list("owner-1", {})).map((run) => (run.payload as { model: unknown }).model)).toEqual(expect.arrayContaining([haiku, sonnet]));
  await app.close();
});

test.each([
  ["fora da lista do provedor", { ...body, model: { provider: "anthropic", model: "claude-3", effort: "low" } }],
  ["de um provedor fora do catalogo", { ...body, model: { provider: "azure", model: "gpt-6.2-sol", effort: "low" } }],
  ["sem modelo", { userId: "owner-1", text: "oi", clientMessageId: "m1" }],
  ["sem clientMessageId", { userId: "owner-1", text: "oi", model: haiku }],
  ["texto vazio", { ...body, text: "  " }],
  ["projectId que nao e ulid", { ...body, projectId: "braid" }],
])("recusa %s com 400", async (_label, payload) => {
  const app = setup();

  expect((await post(app, payload)).status).toBe(400);
  expect(await kit.store.conversations.list("owner-1")).toEqual([]);
  await app.close();
});

test("outro usuario no corpo e 403 e a sessao de outro usuario e 404", async () => {
  const app = setup();
  const theirs = await post(app, { ...body, userId: "other" }, "other");

  expect((await post(app, { ...body, userId: "other" })).status).toBe(403);
  expect((await post(app, { ...body, sessionId: theirs.body.id })).status).toBe(404);
  await app.close();
});

describe("o Claude Code da assinatura (ADR 0037)", () => {
  const claude = { ...body, model: { provider: "claude_code", model: "default", effort: "medium" } };
  const noKeys = () => {
    vi.stubEnv("BRAID_CLAUDE_CODE", "on");
  };

  test("so o dono desta maquina usa, mesmo sem as ferramentas da agenda: o turno guarda a escolha", async () => {
    noKeys();
    stubMachineOwner("owner-1");
    const app = setup();

    const response = await post(app, claude);

    expect(response.status).toBe(202);
    expect(response.body).toMatchObject({ route: "model", model: claude.model });
    expect((await kit.store.runs.list("owner-1", {}))[0]?.payload).toEqual({ text: "oi", route: "model", model: claude.model });
    await app.close();
  });

  test("quem nao e o dono recebe 403 sem que o claude seja consultado, e nada e criado", async () => {
    noKeys();
    stubMachineOwner("dono");
    const app = setup();

    const response = await post(app, { ...claude, userId: "owner-1" });

    expect(response.status).toBe(403);
    expect(probe.status).not.toHaveBeenCalled();
    expect(await kit.store.conversations.list("owner-1")).toEqual([]);
    await app.close();
  });

  test("sem a chave do dono o provedor nao liga e a rota responde 400", async () => {
    noKeys();
    stubMachineOwner(undefined);
    const app = setup();

    expect((await post(app, claude)).status).toBe(400);
    await app.close();
  });

  test("com a chave revogada ou o auth fora do ar ninguem usa, nem o dono de antes (falha fechada)", async () => {
    noKeys();
    for (const reach of ["recusada", "fora do ar"]) {
      stubMachineOwner("owner-1", reach === "recusada" ? REVOKED_OWNER_KEY : "bak_owner-1-auth-fora");
      if (reach === "fora do ar") {
        vi.stubGlobal("fetch", async () => {
          throw new TypeError("fetch failed");
        });
      }
      const app = setup();

      expect((await post(app, claude)).status, reach).toBe(400);
      expect(await kit.store.conversations.list("owner-1"), reach).toEqual([]);
      await app.close();
    }
  });
});

test("a mensagem ao modelo aceita os mesmos 12.000 caracteres do chat, e um a mais e recusado", async () => {
  const app = setup();
  const text = "á".repeat(12_000);

  expect((await post(app, { ...body, text })).status).toBe(202);
  expect((await post(app, { ...body, text: `${text}a`, clientMessageId: "m2" })).status).toBe(400);

  const runs = await kit.store.runs.list("owner-1", {});
  expect(runs.map((run) => (run.payload as { text: string }).text)).toEqual([text]);
  await app.close();
});
