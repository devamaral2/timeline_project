import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seedPerson, type SeededPerson } from "../../testing/access-key-fixtures";
import { createTestApp, type TestApp } from "../../testing/create-test-app";
import { startFakeHttpServer, type FakeHttpServer } from "../../testing/fake-http-server";

/**
 * A pergunta "esta pessoa e administradora?" na porta interna (#492): o worker a faz antes de usar a chave do app fora do
 * modelo gratis. Vale o que o banco diz agora, a mesma regra do cabecalho que a API recebe (#488), e a duvida e "nao".
 */
describe("a porta interna diz se a pessoa e administradora", () => {
  let upstream: FakeHttpServer;
  let app: TestApp;
  let chefe: SeededPerson;
  let membro: SeededPerson;

  beforeEach(async () => {
    upstream = await startFakeHttpServer(() => ({ status: 200, body: "ok" }));
    app = await createTestApp({ API_SERVICE_URL: upstream.url }, { ensureSigningKey: true, internalPort: 0 });
    chefe = await seedPerson(app.core.database, "chefe", ["admin"]);
    membro = await seedPerson(app.core.database, "membro");
  });

  afterEach(async () => {
    await app.close();
    await upstream.close();
  });

  const ask = (body: unknown) =>
    fetch(`${app.internalUrl}/internal/admin`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  const adminOf = async (userId: string): Promise<boolean> => {
    const response = await ask({ userId });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body: unknown = await response.json();
    expect(body).toEqual({ admin: expect.any(Boolean) });
    return typeof body === "object" && body !== null && "admin" in body && body.admin === true;
  };

  it("diz que sim para quem administra e que nao para a pessoa comum", async () => {
    expect(await adminOf(chefe.id)).toBe(true);
    expect(await adminOf(membro.id)).toBe(false);
  });

  it("uma pessoa que nao existe nao e administradora", async () => {
    expect(await adminOf("user-que-nao-existe")).toBe(false);
  });

  it("perder o papel vale na pergunta seguinte", async () => {
    expect(await adminOf(chefe.id)).toBe(true);
    await app.core.database.query("UPDATE user_roles SET role_key = 'member' WHERE user_id = $1", [chefe.id]);
    expect(await adminOf(chefe.id)).toBe(false);
  });

  it("um deny direto tira o administrador, como no cabecalho da API", async () => {
    await app.core.database.query("INSERT INTO user_permissions (user_id, permission, effect) VALUES ($1, 'task:delete', 'deny')", [chefe.id]);
    expect(await adminOf(chefe.id)).toBe(false);
  });

  it("a conta suspensa nao e administradora", async () => {
    await app.core.database.query("UPDATE users SET status = 'suspended' WHERE id = $1", [chefe.id]);
    expect(await adminOf(chefe.id)).toBe(false);
  });

  it("recusa o corpo fora do formato, sem campo extra", async () => {
    expect((await ask({})).status).toBe(400);
    expect((await ask({ userId: chefe.id, admin: true })).status).toBe(400);
  });

  it("nao existe na porta publica", async () => {
    const response = await fetch(`${app.url}/internal/admin`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: chefe.id }),
    });
    expect(response.status).toBe(404);
  });
});
