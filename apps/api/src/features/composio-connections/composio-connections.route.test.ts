import { expect, test } from "vitest";
import type { ComposioToolkitDto } from "@repo/contracts";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import type { ComposioAccount, ComposioConnectionsGateway } from "../../infrastructure/composio/composio-connections.gateway";
import { createFastifyInstance, registerApiRoutes } from "../../server/route-registrar";
import {
  deleteComposioConnectionRoute,
  listComposioConnectionsRoute,
  searchComposioToolkitsRoute,
  startComposioConnectionRoute,
} from "./composio-connections.route";
import {
  DeleteComposioConnectionUseCase,
  ListComposioConnectionsUseCase,
  SearchComposioToolkitsUseCase,
  StartComposioConnectionUseCase,
} from "./composio-connections.usecase";

const KEY = "gateway-key-with-at-least-32-characters";
const session = { "x-auth-gateway-key": KEY, "x-auth-user-id": "auth-user-1" };

const gmail: ComposioToolkitDto = { slug: "gmail", name: "Gmail", logo: "https://logo/gmail.svg", description: "E-mail" };
const github: ComposioToolkitDto = { slug: "github", name: "GitHub", logo: null, description: null };

class FakeComposio implements ComposioConnectionsGateway {
  accounts = new Map<string, ComposioAccount[]>([
    ["auth-user-1", [
      { id: "ca_expired", toolkitSlug: "github", status: "EXPIRED", alias: null, createdAt: "2026-12-01T00:00:00Z" },
      { id: "ca_gmail", toolkitSlug: "gmail", status: "ACTIVE", alias: "pessoal", createdAt: "2026-12-02T00:00:00Z" },
      { id: "ca_abandoned", toolkitSlug: "notion", status: "INITIATED", alias: null, createdAt: "2026-12-03T00:00:00Z" },
    ]],
    ["other-user", [{ id: "ca_other", toolkitSlug: "gmail", status: "ACTIVE", alias: null, createdAt: "2026-12-02T00:00:00Z" }]],
  ]);
  searches: Array<{ query: string; limit: number }> = [];
  started: Array<{ userId: string; toolkit: string; callbackUrl?: string }> = [];
  deleted: string[] = [];

  searchToolkits(query: string, limit: number) {
    this.searches.push({ query, limit });
    return Promise.resolve([gmail, github]);
  }
  toolkitsBySlug(slugs: readonly string[]) {
    return Promise.resolve([gmail, github].filter((toolkit) => slugs.includes(toolkit.slug)));
  }
  listAccounts(userId: string) {
    return Promise.resolve(this.accounts.get(userId) ?? []);
  }
  startConnection(userId: string, toolkit: string, callbackUrl?: string) {
    this.started.push({ userId, toolkit, callbackUrl });
    return Promise.resolve(`https://connect.composio.dev/link/${toolkit}`);
  }
  deleteAccount(accountId: string) {
    this.deleted.push(accountId);
    return Promise.resolve();
  }
}

function appWith(gateway: ComposioConnectionsGateway | undefined) {
  const app = createFastifyInstance();
  registerApiRoutes(app, [
    listComposioConnectionsRoute(new ListComposioConnectionsUseCase(gateway)),
    searchComposioToolkitsRoute(new SearchComposioToolkitsUseCase(gateway)),
    startComposioConnectionRoute(new StartComposioConnectionUseCase(gateway)),
    deleteComposioConnectionRoute(new DeleteComposioConnectionUseCase(gateway)),
  ], { authInternalServiceKey: KEY, idempotencyStore: new InMemoryIdempotencyStore() });
  return app;
}

test("GET /api/ai/connections lists the user's accounts with the service name, working ones first, without abandoned links", async () => {
  const app = appWith(new FakeComposio());

  const response = await app.inject({ method: "GET", url: "/api/ai/connections", headers: session });

  expect(response.statusCode).toBe(200);
  expect(JSON.parse(response.body)).toEqual({
    configured: true,
    connections: [
      { id: "ca_gmail", toolkit: gmail, status: "ACTIVE", alias: "pessoal", createdAt: "2026-12-02T00:00:00Z" },
      { id: "ca_expired", toolkit: github, status: "EXPIRED", alias: null, createdAt: "2026-12-01T00:00:00Z" },
    ],
  });
  await app.close();
});

test("without the Composio key the list says it is not configured and the other routes answer 404", async () => {
  const app = appWith(undefined);

  const list = await app.inject({ method: "GET", url: "/api/ai/connections", headers: session });
  const search = await app.inject({ method: "GET", url: "/api/ai/connections/toolkits?query=gm", headers: session });
  const start = await app.inject({ method: "POST", url: "/api/ai/connections", headers: session, payload: { toolkit: "gmail", callbackUrl: "http://localhost:3000/u/conexoes" } });
  const remove = await app.inject({ method: "DELETE", url: "/api/ai/connections/ca_gmail", headers: session });

  expect(JSON.parse(list.body)).toEqual({ configured: false, connections: [] });
  expect([search.statusCode, start.statusCode, remove.statusCode]).toEqual([404, 404, 404]);
  await app.close();
});

test("GET /api/ai/connections/toolkits searches the catalog by text with a capped limit", async () => {
  const composio = new FakeComposio();
  const app = appWith(composio);

  const response = await app.inject({ method: "GET", url: "/api/ai/connections/toolkits?query=%20gmail%20", headers: session });
  await app.inject({ method: "GET", url: "/api/ai/connections/toolkits?limit=500", headers: session });

  expect(JSON.parse(response.body)).toEqual([gmail, github]);
  expect(composio.searches).toEqual([{ query: "gmail", limit: 24 }, { query: "", limit: 50 }]);
  await app.close();
});

test("POST /api/ai/connections opens the Connect Link for the signed-in user with the callback", async () => {
  const composio = new FakeComposio();
  const app = appWith(composio);

  const response = await app.inject({
    method: "POST", url: "/api/ai/connections", headers: session,
    payload: { toolkit: "Gmail", callbackUrl: "https://app.braid.local:8443/u1/conexoes" },
  });

  expect(response.statusCode).toBe(200);
  expect(JSON.parse(response.body)).toEqual({ redirectUrl: "https://connect.composio.dev/link/gmail" });
  expect(composio.started).toEqual([{ userId: "auth-user-1", toolkit: "gmail", callbackUrl: "https://app.braid.local:8443/u1/conexoes" }]);
  await app.close();
});

test("POST /api/ai/connections without a callback lets Composio show its own end page (the Android app)", async () => {
  const composio = new FakeComposio();
  const app = appWith(composio);

  const response = await app.inject({ method: "POST", url: "/api/ai/connections", headers: session, payload: { toolkit: "github" } });

  expect(response.statusCode).toBe(200);
  expect(composio.started).toEqual([{ userId: "auth-user-1", toolkit: "github", callbackUrl: undefined }]);
  await app.close();
});

test("POST /api/ai/connections refuses a callback that is not http(s) and a malformed service", async () => {
  const composio = new FakeComposio();
  const app = appWith(composio);

  const badCallback = await app.inject({ method: "POST", url: "/api/ai/connections", headers: session, payload: { toolkit: "gmail", callbackUrl: "javascript:alert(1)" } });
  const badToolkit = await app.inject({ method: "POST", url: "/api/ai/connections", headers: session, payload: { toolkit: "../x", callbackUrl: "https://ok.example/c" } });

  expect([badCallback.statusCode, badToolkit.statusCode]).toEqual([400, 400]);
  expect(composio.started).toEqual([]);
  await app.close();
});

test("DELETE /api/ai/connections/:id removes only the user's own account", async () => {
  const composio = new FakeComposio();
  const app = appWith(composio);

  const own = await app.inject({ method: "DELETE", url: "/api/ai/connections/ca_gmail", headers: session });
  const other = await app.inject({ method: "DELETE", url: "/api/ai/connections/ca_other", headers: session });

  expect(own.statusCode).toBe(204);
  expect(other.statusCode).toBe(404);
  expect(composio.deleted).toEqual(["ca_gmail"]);
  await app.close();
});
