import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { PersonProviders } from "../../api-core/requests/model-catalog";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { createFastifyInstance, registerApiRoutes } from "../../server/route-registrar";
import { getModelOptionsRoute } from "./get-model-options.route";

// O `claude` desta maquina nunca roda no teste: o Claude Code da assinatura responde como se tivesse login.
const probe = vi.hoisted(() => ({
  status: vi.fn(async () => ({ available: true, subscription: "max", models: [{ id: "default", name: "Padrão do Claude Code" }], commands: [] })),
}));
vi.mock("@repo/claude-code", async (importOriginal) => ({ ...(await importOriginal<typeof import("@repo/claude-code")>()), claudeCodeProbe: probe }));

const KEY = "gateway-key-with-at-least-32-characters";
const session = { "x-auth-gateway-key": KEY, "x-auth-user-id": "owner-1" };

const anthropic = { id: "anthropic", name: "Anthropic", defaultModel: "claude-haiku-5-5", models: [{ id: "claude-haiku-5-5", name: "Haiku" }] };
let people: Record<string, PersonProviders>;
beforeEach(() => {
  people = { "owner-1": { providers: [anthropic] }, "someone-else": { providers: [anthropic] } };
});

function setup() {
  const app = createFastifyInstance();
  registerApiRoutes(app, [getModelOptionsRoute(async (userId) => people[userId] ?? { providers: [] })], {
    authInternalServiceKey: KEY,
    idempotencyStore: new InMemoryIdempotencyStore(),
  });
  return app;
}

afterEach(() => vi.unstubAllEnvs());

test("GET /api/requests/model/options lista os provedores que a pessoa ligou e os modelos de cada um", async () => {
  const app = setup();

  const response = await app.inject({ method: "GET", url: "/api/requests/model/options", headers: session });

  expect(response.statusCode).toBe(200);
  const body = JSON.parse(response.body);
  expect(body.providers.map((provider: { id: string }) => provider.id)).toEqual(["anthropic"]);
  expect(body.default).toMatchObject({ provider: "anthropic", model: "claude-haiku-5-5", effort: "medium" });
  expect(body.efforts).toEqual(["low", "medium", "high", "max"]);
  await app.close();
});

test("sem nenhum provedor ligado o modo nao existe para a pessoa, mesmo com chave no ambiente: 404", async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "sk-test");
  people = {};
  const app = setup();

  const response = await app.inject({ method: "GET", url: "/api/requests/model/options", headers: session });

  expect(response.statusCode).toBe(404);
  expect(JSON.parse(response.body)).toEqual({ error: "Not Found" });
  await app.close();
});

test("o Claude Code da assinatura so aparece para o dono desta maquina (ADR 0037), e para os outros o claude nem e consultado", async () => {
  vi.stubEnv("BRAID_CLAUDE_CODE", "on");
  vi.stubEnv("MCP_OWNER_USER_ID", "owner-1");
  probe.status.mockClear();
  const app = setup();
  const providersOf = async (userId: string) =>
    JSON.parse((await app.inject({ method: "GET", url: "/api/requests/model/options", headers: { ...session, "x-auth-user-id": userId } })).body).providers.map((provider: { id: string }) => provider.id);

  expect(await providersOf("someone-else")).toEqual(["anthropic"]);
  expect(probe.status).not.toHaveBeenCalled();
  expect(await providersOf("owner-1")).toEqual(["anthropic", "claude_code"]);
  await app.close();
});

test("quando o Claude Code e o unico provedor, os outros usuarios veem o modo como inexistente: 404", async () => {
  people = {};
  vi.stubEnv("BRAID_CLAUDE_CODE", "on");
  vi.stubEnv("MCP_OWNER_USER_ID", "owner-1");
  const app = setup();

  const response = await app.inject({ method: "GET", url: "/api/requests/model/options", headers: { ...session, "x-auth-user-id": "someone-else" } });

  expect(response.statusCode).toBe(404);
  await app.close();
});
