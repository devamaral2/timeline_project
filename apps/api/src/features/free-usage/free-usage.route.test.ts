import { expect, test } from "vitest";
import { freeUsageOf, type FreeOfferSources } from "../../api-core/requests/free-offer";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { createFastifyInstance, registerApiRoutes } from "../../server/route-registrar";
import { getFreeUsageRoute } from "./free-usage.route";

const KEY = "gateway-key-with-at-least-32-characters";
const session = { "x-auth-gateway-key": KEY, "x-auth-user-id": "ana", "x-auth-credential": "session" };
const sources: FreeOfferSources = { settings: { model: "m", limit: 5 }, used: async () => 2, published: async () => undefined };

function setup(over: Partial<FreeOfferSources> = {}) {
  const app = createFastifyInstance();
  registerApiRoutes(app, [getFreeUsageRoute((actor) => freeUsageOf({ ...sources, ...over }, actor))], { authInternalServiceKey: KEY, idempotencyStore: new InMemoryIdempotencyStore() });
  return app;
}

test("GET /api/ai/free-usage diz o que a pessoa usou e o que resta", async () => {
  const app = setup();
  const response = await app.inject({ method: "GET", url: "/api/ai/free-usage", headers: session });
  expect(response.statusCode).toBe(200);
  expect(JSON.parse(response.body)).toEqual({ status: "limited", model: "m", used: 2, limit: 5, remaining: 3 });
  await app.close();
});

test("o administrador, que o auth diz em sessao, nao tem limite; o cabecalho sem sessao nao vale", async () => {
  const app = setup();
  const admin = await app.inject({ method: "GET", url: "/api/ai/free-usage", headers: { ...session, "x-auth-admin": "true" } });
  expect(JSON.parse(admin.body)).toEqual({ status: "unlimited", model: "m" });
  const pretender = await app.inject({ method: "GET", url: "/api/ai/free-usage", headers: { "x-auth-gateway-key": KEY, "x-auth-user-id": "ana", "x-auth-admin": "true" } });
  expect(pretender.statusCode).toBe(403);
  await app.close();
});

test("sem o uso gratis neste ambiente a resposta e off", async () => {
  const app = setup({ settings: undefined });
  const response = await app.inject({ method: "GET", url: "/api/ai/free-usage", headers: session });
  expect(JSON.parse(response.body)).toEqual({ status: "off" });
  await app.close();
});
