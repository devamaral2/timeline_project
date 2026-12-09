import { afterEach, describe, expect, test, vi } from "vitest";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { createFastifyInstance, registerApiRoutes } from "../../server/route-registrar";
import type { RequestOperations } from "../../api-core/requests/request-operations";
import { startModelRequestRoute } from "./start-model-request.route";

// O `claude` desta maquina nunca roda no teste: o Claude Code da assinatura responde como se tivesse login.
vi.mock("../../infrastructure/claude-code/claude-code-probe", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../infrastructure/claude-code/claude-code-probe")>()),
  claudeCodeProbe: {
    status: async () => ({ available: true, subscription: "max", models: [{ id: "default", name: "Padrão do Claude Code" }], commands: [] }),
  },
}));

const KEY = "gateway-key-with-at-least-32-characters";
const session = { "x-auth-gateway-key": KEY, "x-auth-user-id": "owner-1" };
const accepted = { id: "request-1", route: "model", status: "queued" };
const body = { userId: "owner-1", text: "oi", clientMessageId: "m1", model: { provider: "anthropic", model: "claude-haiku-5-5", effort: "low" } };

function setup() {
  const startModel = vi.fn(async () => accepted);
  const app = createFastifyInstance();
  registerApiRoutes(app, [startModelRequestRoute({ startModel } as unknown as RequestOperations)], {
    authInternalServiceKey: KEY,
    idempotencyStore: new InMemoryIdempotencyStore(),
  });
  return { app, startModel };
}

async function post(app: Awaited<ReturnType<typeof setup>>["app"], payload: unknown) {
  const response = await app.inject({ method: "POST", url: "/api/requests/model", headers: session, payload: payload as string });
  return { status: response.statusCode, body: response.body ? JSON.parse(response.body) : undefined };
}

afterEach(() => vi.unstubAllEnvs());

test("POST /api/requests/model e 404 sem nenhuma chave de provedor, antes mesmo de ler o corpo", async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.stubEnv("OPENAI_API_KEY", "");
  vi.stubEnv("OPENCODE_GO_API_KEY", "");
  vi.stubEnv("OPENROUTER_API_KEY", "");
  const { app, startModel } = setup();

  const response = await post(app, { garbage: true });

  expect(response.status).toBe(404);
  expect(response.body).toEqual({ error: "Not Found" });
  expect(startModel).not.toHaveBeenCalled();
  await app.close();
});

test("aceita a mensagem com o modelo escolhido e responde 202", async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "sk-test");
  const { app, startModel } = setup();

  const response = await post(app, body);

  expect(response.status).toBe(202);
  expect(response.body).toEqual(accepted);
  expect(startModel).toHaveBeenCalledWith(expect.objectContaining(body), { userId: "owner-1" }, undefined);
  await app.close();
});

test("aceita a escolha do OpenCode Go com OPENCODE_GO_API_KEY e recusa um modelo de fora da lista dele", async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.stubEnv("OPENCODE_GO_API_KEY", "go-test");
  const { app, startModel } = setup();
  const go = { ...body, model: { provider: "opencode_go", model: "deepseek-v4.1-flash", effort: "medium" } };

  expect((await post(app, go)).status).toBe(202);
  expect(startModel).toHaveBeenCalledWith(expect.objectContaining(go), { userId: "owner-1" }, undefined);
  expect((await post(app, { ...go, model: { ...go.model, model: "gpt-6-luna" } })).status).toBe(400);
  await app.close();
});

test("com as ferramentas da agenda ligadas, o dono do MCP e passado adiante", async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "sk-test");
  vi.stubEnv("MCP_TOKEN", "mcp-token-with-at-least-32-characters");
  vi.stubEnv("MCP_OWNER_USER_ID", "owner-1");
  const { app, startModel } = setup();

  await post(app, body);

  expect(startModel).toHaveBeenCalledWith(expect.objectContaining(body), { userId: "owner-1" }, "owner-1");
  await app.close();
});

test.each([
  ["fora da lista do provedor", { ...body, model: { provider: "anthropic", model: "claude-3", effort: "low" } }],
  ["sem modelo", { userId: "owner-1", text: "oi", clientMessageId: "m1" }],
])("recusa %s com 400", async (_label, payload) => {
  vi.stubEnv("ANTHROPIC_API_KEY", "sk-test");
  const { app, startModel } = setup();

  expect((await post(app, payload)).status).toBe(400);
  expect(startModel).not.toHaveBeenCalled();
  await app.close();
});

describe("o Claude Code da assinatura (ADR 0037)", () => {
  const claude = { ...body, model: { provider: "claude_code", model: "default", effort: "medium" } };
  const noKeys = () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("OPENCODE_GO_API_KEY", "");
    vi.stubEnv("OPENROUTER_API_KEY", "");
    vi.stubEnv("BRAID_CLAUDE_CODE", "on");
  };

  test("so o dono desta maquina usa, mesmo sem as ferramentas da agenda ligadas", async () => {
    noKeys();
    vi.stubEnv("MCP_TOKEN", "");
    vi.stubEnv("MCP_OWNER_USER_ID", "dono");
    const { app, startModel } = setup();

    expect((await post(app, claude)).status).toBe(202);
    // `startModel` recusa com 403 quem nao e o dono passado aqui.
    expect(startModel).toHaveBeenCalledWith(expect.objectContaining(claude), { userId: "owner-1" }, "dono");
    await app.close();
  });

  test("sem o dono configurado o provedor nao liga e a rota responde 404", async () => {
    noKeys();
    vi.stubEnv("MCP_OWNER_USER_ID", "");
    const { app, startModel } = setup();

    expect((await post(app, claude)).status).toBe(404);
    expect(startModel).not.toHaveBeenCalled();
    await app.close();
  });
});
