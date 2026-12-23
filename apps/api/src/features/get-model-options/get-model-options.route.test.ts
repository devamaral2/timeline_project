import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { PersonProviders } from "../../api-core/requests/model-catalog";
import { stubMachineOwner } from "../../testing/machine-owner";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { createFastifyInstance } from "../../server/route-registrar";
import { freeOfferOf, type FreeOfferSources } from "../../api-core/requests/free-offer";
import { getModelOptionsRoute } from "./get-model-options.route";
import { as, asAdmin, registerApiRoutes } from "../../testing/auth-badges";

// O `claude` desta maquina nunca roda no teste: o Claude Code da assinatura responde como se tivesse login.
const probe = vi.hoisted(() => ({
  status: vi.fn(async () => ({ available: true, subscription: "max", models: [{ id: "default", name: "Padrão do Claude Code" }], commands: [] })),
}));
vi.mock("@repo/claude-code", async (importOriginal) => ({ ...(await importOriginal<typeof import("@repo/claude-code")>()), claudeCodeProbe: probe }));

const session = as("owner-1");

interface Body { companies: { models: { connections: { provider: string; model: string }[] }[] }[] }
const connectionsIn = (body: Body) => body.companies.flatMap((company) => company.models.flatMap((model) => model.connections));
/** Os provedores que as opcoes oferecem, em ordem de id: a ordem da tela e a das empresas. */
const providersIn = (body: Body) => [...new Set(connectionsIn(body).map((connection) => connection.provider))].sort();
const freeModelsIn = (body: Body) => connectionsIn(body).filter((connection) => connection.provider === "free").map((connection) => connection.model).sort();

const anthropic = { id: "anthropic", name: "Anthropic", defaultModel: "claude-haiku-5-5", models: [{ id: "claude-haiku-5-5", name: "Haiku" }] };
let people: Record<string, PersonProviders>;
beforeEach(() => {
  people = { "owner-1": { providers: [anthropic] }, "someone-else": { providers: [anthropic] } };
});

function setup() {
  const app = createFastifyInstance();
  registerApiRoutes(app, [getModelOptionsRoute(async (userId) => people[userId] ?? { providers: [] })], {
    idempotencyStore: new InMemoryIdempotencyStore(),
  });
  return app;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test("GET /api/requests/model/options lista os provedores que a pessoa ligou e os modelos de cada um", async () => {
  const app = setup();

  const response = await app.inject({ method: "GET", url: "/api/requests/model/options", headers: session });

  expect(response.statusCode).toBe(200);
  const body = JSON.parse(response.body);
  expect(providersIn(body)).toEqual(["anthropic"]);
  expect(body.default).toMatchObject({ provider: "anthropic", model: "claude-haiku-5-5", effort: "medium" });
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
  stubMachineOwner("owner-1");
  probe.status.mockClear();
  const app = setup();
  const providersOf = async (userId: string) =>
    providersIn(JSON.parse((await app.inject({ method: "GET", url: "/api/requests/model/options", headers: as(userId) })).body));

  expect(await providersOf("someone-else")).toEqual(["anthropic"]);
  expect(probe.status).not.toHaveBeenCalled();
  expect(await providersOf("owner-1")).toEqual(["anthropic", "claude_code"]);
  await app.close();
});

test("quando o Claude Code e o unico provedor, os outros usuarios veem o modo como inexistente: 404", async () => {
  people = {};
  vi.stubEnv("BRAID_CLAUDE_CODE", "on");
  stubMachineOwner("owner-1");
  const app = setup();

  const response = await app.inject({ method: "GET", url: "/api/requests/model/options", headers: as("someone-else") });

  expect(response.statusCode).toBe(404);
  await app.close();
});

const freeSources = (over: Partial<FreeOfferSources> = {}): FreeOfferSources => ({
  settings: async () => ({ model: "~deepseek/deepseek-flash-latest", limit: 3 }),
  used: async () => 1,
  published: async () => [{ id: "openrouter", name: "OpenRouter", models: [{ id: "x-ai/grok-4.7", name: "Grok 4.7" }] }],
  ...over,
});

function setupWithFree(over: Partial<FreeOfferSources> = {}) {
  const app = createFastifyInstance();
  registerApiRoutes(app, [getModelOptionsRoute(async (userId) => people[userId] ?? { providers: [] }, (actor) => freeOfferOf(freeSources(over), actor))], {
    idempotencyStore: new InMemoryIdempotencyStore(),
  });
  return app;
}

test("quem nao tem provedor mas tem pedidos gratis recebe o modelo gratis, com o que resta, em vez do 404", async () => {
  people = {};
  const app = setupWithFree();

  const response = await app.inject({ method: "GET", url: "/api/requests/model/options", headers: session });

  expect(response.statusCode).toBe(200);
  const body = JSON.parse(response.body);
  expect(providersIn(body)).toEqual(["free"]);
  expect(body.default).toMatchObject({ provider: "free", model: "~deepseek/deepseek-flash-latest" });
  expect(body.free).toEqual({ status: "limited", model: "~deepseek/deepseek-flash-latest", used: 1, limit: 3, remaining: 2 });
  await app.close();
});

test("esgotado o total e sem provedor, o modo some (404); com a chave salva, so o gratis sai do seletor", async () => {
  people = {};
  const spent = await setupWithFree({ used: async () => 3 }).inject({ method: "GET", url: "/api/requests/model/options", headers: session });
  expect(spent.statusCode).toBe(404);

  people = { "someone-else": { providers: [anthropic] } };
  const keyed = setupWithFree({ used: async () => 3 });
  const response = await keyed.inject({ method: "GET", url: "/api/requests/model/options", headers: as("someone-else") });
  const body = JSON.parse(response.body);
  expect(providersIn(body)).toEqual(["anthropic"]);
  expect(body.free).toMatchObject({ status: "limited", remaining: 0 });
});

test("o administrador, que o auth diz em sessao, ve os outros modelos do OpenRouter; o chute sem o crachá de administrador não o faz", async () => {
  people = {};
  const app = setupWithFree();
  const admin = await app.inject({ method: "GET", url: "/api/requests/model/options", headers: asAdmin("owner-1") });
  const body = JSON.parse(admin.body);
  expect(body.free).toEqual({ status: "unlimited", model: "~deepseek/deepseek-flash-latest" });
  expect(freeModelsIn(body)).toEqual(["x-ai/grok-4.7", "~deepseek/deepseek-flash-latest"].sort());

  const common = await app.inject({ method: "GET", url: "/api/requests/model/options", headers: session });
  expect(freeModelsIn(JSON.parse(common.body))).toHaveLength(1);
  await app.close();
});
