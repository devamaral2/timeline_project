import { forwardedBadge } from "../testing/badges";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seedPerson, signIn, type Person } from "../testing/access-key-fixtures";
import { createTestApp, type TestApp } from "../testing/create-test-app";
import { startFakeHttpServer, type FakeHttpServer } from "../testing/fake-http-server";

/**
 * O papel de administrador na identidade que o auth entrega a API (#488), com o auth e o banco de verdade: vale o que o
 * banco diz agora, nao o que o JWT guardou no login.
 */
describe("o auth diz a API se a pessoa e administradora", () => {
  let upstream: FakeHttpServer;
  let app: TestApp;
  let chefe: Person;
  let membro: Person;

  beforeEach(async () => {
    upstream = await startFakeHttpServer(() => ({ status: 200, body: "ok" }));
    app = await createTestApp({ API_SERVICE_URL: upstream.url }, { ensureSigningKey: true });
    chefe = await signIn(app, await seedPerson(app.core.database, "chefe", ["admin"]));
    membro = await signIn(app, await seedPerson(app.core.database, "membro"));
  });

  afterEach(async () => {
    await app.close();
    await upstream.close();
  });

  const call = (path: string, bearer: string | undefined, init: { method?: string; headers?: Record<string, string> } = {}) =>
    fetch(`${app.url}${path}`, {
      method: init.method ?? "GET",
      headers: { ...(bearer ? { authorization: `Bearer ${bearer}` } : {}), ...init.headers },
    });

  /** O que o cracha do ultimo pedido diz sobre o papel: `true` so numa sessao de administradora. */
  const forwardedAdmin = async () => (await forwardedBadge(upstream.requests.at(-1), app.core.signingKeyService))?.admin;
  /** O cabecalho que um cliente forjaria: o auth o descarta, e a API nem o le. */
  const ADMIN_HEADER = "x-auth-admin";

  it("marca a sessao de administrador, inclusive no stream", async () => {
    for (const path of ["/api/tasks", "/api/agent-runs/r1/stream"]) {
      expect((await call(path, chefe.accessToken)).status).toBe(200);
      expect(await forwardedAdmin(), path).toBe(true);
    }
  });

  it("nao marca a pessoa comum, mesmo quando ela se diz administradora", async () => {
    const response = await call("/api/tasks", membro.accessToken, { headers: { [ADMIN_HEADER]: "true" } });

    expect(response.status).toBe(200);
    expect(await forwardedAdmin()).toBe(false);
    expect(upstream.requests.at(-1)?.headers[ADMIN_HEADER]).toBeUndefined();
  });

  it("perder o papel vale no pedido seguinte, com o mesmo token", async () => {
    await call("/api/tasks", chefe.accessToken);
    expect(await forwardedAdmin()).toBe(true);

    await app.core.database.query("UPDATE user_roles SET role_key = 'member' WHERE user_id = $1", [chefe.id]);

    expect((await call("/api/tasks", chefe.accessToken)).status).toBe(200);
    expect(await forwardedAdmin()).toBe(false);
  });

  it("um deny direto tira o administrador no pedido seguinte", async () => {
    await app.core.database.query("INSERT INTO user_permissions (user_id, permission, effect) VALUES ($1, 'task:delete', 'deny')", [chefe.id]);

    expect((await call("/api/tasks", chefe.accessToken)).status).toBe(200);
    expect(await forwardedAdmin()).toBe(false);
  });

  it("a chave de acesso de quem administra nao conta como administradora", async () => {
    const created = await fetch(`${app.url}/auth/access-keys`, {
      method: "POST",
      headers: { authorization: `Bearer ${chefe.accessToken}`, "content-type": "application/json" },
      body: JSON.stringify({ name: "claude" }),
    });
    expect(created.status).toBe(201);
    const { key } = (await created.json()) as { key: string };

    const response = await call("/api/tasks", key, { headers: { [ADMIN_HEADER]: "true" } });

    expect(response.status).toBe(200);
    expect(await forwardedBadge(upstream.requests.at(-1), app.core.signingKeyService)).toMatchObject({ userId: chefe.id, credential: "access-key", admin: false });
  });

  it("o visitante do link da agenda de quem administra nao conta como administrador", async () => {
    const created = await fetch(`${app.url}/auth/share-link`, {
      method: "POST",
      headers: { authorization: `Bearer ${chefe.accessToken}` },
    });
    expect(created.status).toBeLessThan(300);
    const { token } = (await created.json()) as { token: string };

    const response = await call("/api/tasks", undefined, { headers: { "x-share-token": token, [ADMIN_HEADER]: "true" } });

    expect(response.status).toBe(200);
    expect(await forwardedBadge(upstream.requests.at(-1), app.core.signingKeyService)).toMatchObject({ userId: chefe.id, credential: "share-link", admin: false });
  });
});
