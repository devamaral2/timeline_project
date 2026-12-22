import { ACCESS_KEY_OWNER_PATH } from "@repo/runtime/machine-owner";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seedPerson, signIn, type Person } from "../../testing/access-key-fixtures";
import { createTestApp, type TestApp } from "../../testing/create-test-app";
import { startFakeHttpServer, type FakeHttpServer } from "../../testing/fake-http-server";

/**
 * A porta interna diz de quem e uma chave de acesso: e como a maquina descobre o dono dela, sem guardar um id (ADR 0037). Vale o
 * que o banco diz agora: chave revogada, vencida ou de conta suspensa nao tem dono. A chave viaja no corpo, nunca na URL.
 */
describe("a porta interna diz de quem e a chave de acesso", () => {
  let upstream: FakeHttpServer;
  let app: TestApp;
  let ana: Person;

  beforeEach(async () => {
    upstream = await startFakeHttpServer(() => ({ status: 200, body: "ok" }));
    app = await createTestApp({ API_SERVICE_URL: upstream.url }, { ensureSigningKey: true, internalPort: 0 });
    ana = await signIn(app, await seedPerson(app.core.database, "ana"));
  });

  afterEach(async () => {
    await app.close();
    await upstream.close();
  });

  const createKey = async (body: Record<string, unknown> = { name: "claude" }) => {
    const response = await fetch(`${app.url}/auth/access-keys`, {
      method: "POST",
      headers: { authorization: `Bearer ${ana.accessToken}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(response.status).toBe(201);
    return (await response.json()) as { id: string; key: string };
  };

  const ask = (body: unknown, base: string = app.internalUrl ?? "") =>
    fetch(`${base}${ACCESS_KEY_OWNER_PATH}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  it("devolve so o id de quem criou a chave, sem guardar nada no cache", async () => {
    const { key } = await createKey();

    const response = await ask({ key });

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ userId: ana.id });
  });

  it("a chave revogada deixa de ter dono no pedido seguinte", async () => {
    const { id, key } = await createKey();
    expect((await ask({ key })).status).toBe(200);

    const revoked = await fetch(`${app.url}/auth/access-keys/${id}`, { method: "DELETE", headers: { authorization: `Bearer ${ana.accessToken}` } });
    expect(revoked.status).toBe(204);

    expect((await ask({ key })).status).toBe(401);
  });

  it("recusa a chave vencida, a desconhecida e a de conta suspensa", async () => {
    const vencida = await createKey({ name: "vence", expiresAt: new Date(Date.now() + 3_600_000).toISOString() });
    await app.core.database.query("UPDATE device_keys SET expires_at = $2 WHERE id = $1", [vencida.id, new Date(Date.now() - 1000)]);
    expect((await ask({ key: vencida.key })).status).toBe(401);

    expect((await ask({ key: "bak_chave-que-nao-existe" })).status).toBe(401);

    const { key } = await createKey();
    await app.core.database.query("UPDATE users SET status = 'suspended' WHERE id = $1", [ana.id]);
    expect((await ask({ key })).status).toBe(401);
  });

  it("recusa o que nao e uma chave de acesso: a sessao, a chave de dispositivo e o corpo com campo extra", async () => {
    const { key } = await createKey();
    expect((await ask({ key: ana.accessToken })).status).toBe(400);
    expect((await ask({ key: "bdk_qualquer" })).status).toBe(400);
    expect((await ask({})).status).toBe(400);
    expect((await ask({ key, userId: "outra" })).status).toBe(400);
  });

  it("nao cita a chave na resposta de erro", async () => {
    const response = await ask({ key: "bak_chave-que-nao-existe" });

    expect(await response.text()).not.toContain("chave-que-nao-existe");
  });

  it("nao existe na porta publica", async () => {
    const { key } = await createKey();

    expect((await ask({ key }, app.url)).status).toBe(404);
  });
});
