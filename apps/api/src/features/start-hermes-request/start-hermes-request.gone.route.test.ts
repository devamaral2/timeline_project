import { expect, test } from "vitest";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { createFastifyInstance, registerApiRoutes } from "../../server/route-registrar";
import { startHermesRequestGoneRoute } from "./start-hermes-request.gone.route";
import { startHermesRequestOperation } from "./start-hermes-request.route";

const KEY = "gateway-key-with-at-least-32-characters";

function setup() {
  const app = createFastifyInstance();
  registerApiRoutes(app, [startHermesRequestGoneRoute()], { authInternalServiceKey: KEY, idempotencyStore: new InMemoryIdempotencyStore() });
  return app;
}
const headers = { "x-auth-gateway-key": KEY, "x-auth-user-id": "owner-1" };

test("a operacao e a da rota antiga: o documento da API nao muda", () => {
  const { method, path, status, authentication } = startHermesRequestGoneRoute();
  expect({ method, path, status, authentication }).toEqual(startHermesRequestOperation);
});

test("responde 404 com o corpo de sempre, com corpo valido ou nao: o Hermes nao existe", async () => {
  const app = setup();
  for (const payload of [{ userId: "owner-1", text: "oi", clientMessageId: "m1" }, { garbage: true }]) {
    const response = await app.inject({ method: "POST", url: "/api/requests/hermes", headers, payload });
    expect(response.statusCode).toBe(404);
    expect(JSON.parse(response.body)).toEqual({ error: "Not Found" });
  }
  await app.close();
});

test("sem a identidade do gateway continua 401", async () => {
  const app = setup();
  expect((await app.inject({ method: "POST", url: "/api/requests/hermes", payload: {} })).statusCode).toBe(401);
  await app.close();
});
