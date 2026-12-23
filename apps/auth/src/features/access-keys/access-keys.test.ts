import { ACCESS_KEY_PREFIX, type AccessKeySummary, type CreatedAccessKey } from "@repo/contracts/access-key";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ANONYMOUS_CONTEXT } from "../../common/request-context";
import { CryptoSecretGenerator } from "../../common/secret-generator";
import { SECURITY_POLICY } from "../../config/security-policy";
import { seedPerson, signIn, type Person } from "../../testing/access-key-fixtures";
import { forwardedBadge } from "../../testing/badges";
import { createTestApp, type TestApp } from "../../testing/create-test-app";
import { startFakeHttpServer, type FakeHttpServer } from "../../testing/fake-http-server";
import { IssueDeviceKeyUseCase } from "../device-keys/usecases/issue-device-key.usecase";

type KeyList = { keys: AccessKeySummary[] };

describe("chave de acesso", () => {
  let upstream: FakeHttpServer;
  let app: TestApp;
  let ana: Person;
  let bruno: Person;

  beforeEach(async () => {
    upstream = await startFakeHttpServer(() => ({ status: 200, body: "ok" }));
    app = await createTestApp({ API_SERVICE_URL: upstream.url }, { ensureSigningKey: true });
    ana = await signIn(app, await seedPerson(app.core.database, "ana"));
    bruno = await signIn(app, await seedPerson(app.core.database, "bruno"));
  });

  afterEach(async () => {
    await app.close();
    await upstream.close();
  });

  const call = (path: string, bearer?: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) =>
    fetch(`${app.url}${path}`, {
      method: init.method ?? "GET",
      headers: {
        ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
        ...(init.body === undefined ? {} : { "content-type": "application/json" }),
        ...init.headers,
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });

  const createKey = async (person: Person, body: Record<string, unknown> = { name: "claude" }): Promise<CreatedAccessKey> => {
    const response = await call("/auth/access-keys", person.accessToken, { method: "POST", body });
    expect(response.status).toBe(201);
    return (await response.json()) as CreatedAccessKey;
  };

  const listKeys = async (person: Person): Promise<AccessKeySummary[]> => {
    const response = await call("/auth/access-keys", person.accessToken);
    expect(response.status).toBe(200);
    const body: KeyList = (await response.json()) as KeyList;
    return body.keys;
  };

  const revoke = (person: Person, keyId: string) =>
    call(`/auth/access-keys/${keyId}`, person.accessToken, { method: "DELETE" });

  describe("criar, listar e revogar, com sessão", () => {
    it("entrega a chave inteira só na criação e lista nome, final, criação, validade e último uso", async () => {
      const expiresAt = new Date(Date.now() + 3_600_000).toISOString();
      const created = await createKey(ana, { name: "  Claude Code  ", expiresAt });

      expect(created.key.startsWith(ACCESS_KEY_PREFIX)).toBe(true);
      expect(created).toMatchObject({ name: "Claude Code", expiresAt, lastUsedAt: null, lastFour: created.key.slice(-4) });
      const listed = await listKeys(ana);
      expect(listed).toEqual([{ id: created.id, name: "Claude Code", lastFour: created.key.slice(-4), createdAt: created.createdAt, expiresAt, lastUsedAt: null }]);
      expect(JSON.stringify(listed)).not.toContain(created.key);

      expect((await call("/api/tasks", created.key)).status).toBe(200);
      expect((await listKeys(ana))[0]?.lastUsedAt).toEqual(expect.any(String));
    });

    it("recusa nome vazio, nome grande demais, campo a mais e validade no passado", async () => {
      for (const body of [{}, { name: "   " }, { name: "x".repeat(81) }, { name: "ok", scope: "tudo" }, { name: "ok", expiresAt: "amanhã" }]) {
        expect((await call("/auth/access-keys", ana.accessToken, { method: "POST", body })).status, JSON.stringify(body)).toBe(400);
      }
      const past = await call("/auth/access-keys", ana.accessToken, { method: "POST", body: { name: "ok", expiresAt: "2020-01-01T00:00:00.000Z" } });
      expect(past.status).toBe(422);
      expect(await past.json()).toEqual({ code: "expiry_in_past" });
      expect(await listKeys(ana)).toEqual([]);
    });

    it("não lista as chaves de dispositivo, e o comando delas não revoga chave de acesso", async () => {
      const users = app.core.userRepository;
      await new IssueDeviceKeyUseCase(users, app.core.deviceKeyRepository, app.core.clock, new CryptoSecretGenerator())
        .execute({ email: ana.email, label: "pc", context: ANONYMOUS_CONTEXT });
      const created = await createKey(ana);

      expect((await listKeys(ana)).map((key) => key.id)).toEqual([created.id]);
      expect(await app.core.deviceKeyRepository.revoke({ id: created.id, now: new Date(), context: ANONYMOUS_CONTEXT })).toBe("not_found");
      expect((await call("/api/tasks", created.key)).status).toBe(200);
    });

    it("uma pessoa não lista nem revoga a chave da outra: a resposta é a de um id que não existe", async () => {
      const created = await createKey(ana);

      expect(await listKeys(bruno)).toEqual([]);
      const foreign = await revoke(bruno, created.id);
      const unknown = await revoke(bruno, "01J0000000000000000000000Z");
      expect(foreign.status).toBe(404);
      expect(unknown.status).toBe(404);
      expect(await foreign.json()).toEqual(await unknown.json());
      expect((await call("/api/tasks", created.key)).status).toBe(200);
    });

    it("revogar vale no pedido seguinte, sai da lista e repetir não é erro", async () => {
      const created = await createKey(ana);
      expect((await call("/api/tasks", created.key)).status).toBe(200);

      expect((await revoke(ana, created.id)).status).toBe(204);

      expect((await call("/api/tasks", created.key)).status).toBe(401);
      expect(await listKeys(ana)).toEqual([]);
      expect((await revoke(ana, created.id)).status).toBe(204);
    });

    it("exige sessão: sem credencial ou com a própria chave, nada de conta abre", async () => {
      const created = await createKey(ana);
      const routes: [string, string][] = [
        ["GET", "/auth/access-keys"], ["POST", "/auth/access-keys"], ["DELETE", `/auth/access-keys/${created.id}`],
        ["GET", "/auth/me"], ["POST", "/auth/logout-all"], ["POST", "/auth/admin/invites"],
        ["GET", "/auth/share-link"], ["POST", "/auth/share-link"], ["DELETE", "/auth/share-link"],
      ];
      for (const [method, path] of routes) {
        const body = method === "POST" ? { name: "outra" } : undefined;
        expect((await call(path, created.key, { method, body })).status, `${method} ${path}`).toBe(401);
        expect((await call(path, undefined, { method, body })).status, `${method} ${path}`).toBe(401);
      }
      expect(await listKeys(ana)).toHaveLength(1);
    });
  });

  describe("usar a chave na API", () => {
    it("repassa como a dona, dizendo o tipo da credencial, sem sessão, sem a chave e sem a execução inventada", async () => {
      const created = await createKey(ana);

      const response = await call("/api/tasks", created.key, {
        method: "POST",
        body: { name: "t", userId: bruno.id },
        headers: { "x-auth-user-id": bruno.id, "x-auth-session-id": "falsa", "x-auth-credential": "session", "x-braid-run-id": "run-inventada" },
      });

      expect(response.status).toBe(200);
      const headers = upstream.requests[0]?.headers;
      expect(await forwardedBadge(upstream.requests[0], app.core.signingKeyService)).toMatchObject({
        userId: ana.id,
        credential: "access-key",
        sessionId: undefined,
        runId: undefined,
        admin: false,
      });
      expect(headers?.["x-auth-user-id"]).toBeUndefined();
      expect(headers?.["x-auth-credential"]).toBeUndefined();
      expect(headers?.authorization).toBeUndefined();
    });

    it("a sessão também diz o tipo da credencial", async () => {
      await call("/api/tasks", ana.accessToken, { headers: { "x-auth-credential": "access-key" } });

      expect(await forwardedBadge(upstream.requests[0], app.core.signingKeyService)).toMatchObject({ credential: "session", userId: ana.id });
    });

    it.each([
      ["DELETE", "/api/tasks/t1"],
      ["DELETE", "/api/artifacts/a1"],
      ["DELETE", "/api/recurrences/r1"],
      ["PATCH", "/api/projects/p1"],
      ["PUT", "/api/artifacts/a1/bookmark"],
      ["GET", "/api/requests"],
      ["POST", "/api/requests"],
      ["GET", "/api/requests/r1"],
      ["POST", "/api/requests/model"],
      ["PATCH", "/api/requests/scheduled/s1"],
      ["POST", "/api/requests/scheduled/s1/activation"],
      ["POST", "/api/requests/scheduled/s1/runs"],
      ["PUT", "/api/requests/scheduled/s1"],
      ["PUT", "/api/requests/local/s1"],
      ["POST", "/api/agent-runs"],
      ["GET", "/api/agent-runs"],
      ["GET", "/api/threads"],
      ["GET", "/api/ai/agent-files"],
      ["GET", "/api/connections/composio"],
      ["GET", "/api/tags/suggestions"],
      ["POST", "/api/tasks/daily-reading"],
      ["POST", "/api/tasks/transcription-requests"],
      ["POST", "/api/transcription-worker/next"],
      ["PUT", "/api/deploy-report/runs/run-1"],
      ["PUT", "/api/deploy-report/runs/run-1/steps/unit/log"],
      ["GET", "/api/rota-que-ainda-nao-existe"],
      ["GET", "/api/tasks/tracked/../../requests"],
    ])("recusa com 403 a rota fora da lista: %s %s", async (method, path) => {
      const created = await createKey(ana);

      const response = await call(path, created.key, { method, body: method === "GET" ? undefined : {} });

      expect(response.status).toBe(403);
      expect(upstream.requests).toHaveLength(0);
    });

    it("recusa com 401 a chave desconhecida, vencida ou de pessoa que não está ativa", async () => {
      const created = await createKey(ana);
      const expiring = await createKey(ana, { name: "curta", expiresAt: new Date(Date.now() + 60_000).toISOString() });
      expect((await call("/api/tasks", expiring.key)).status).toBe(200);
      await app.core.database.query("UPDATE device_keys SET expires_at = $2 WHERE id = $1", [expiring.id, new Date(Date.now() - 1000)]);

      expect((await call("/api/tasks", `${ACCESS_KEY_PREFIX}desconhecida`)).status).toBe(401);
      expect((await call("/api/tasks", expiring.key)).status).toBe(401);

      await app.core.database.query("UPDATE users SET status = 'suspended' WHERE id = $1", [ana.id]);
      expect((await call("/api/tasks", created.key)).status).toBe(401);
      expect((await call("/api/transcription-worker/next", created.key, { method: "POST", body: {} })).status).toBe(401);
      expect(upstream.requests).toHaveLength(1);
    });

    it("a permissão é a do papel da pessoa, a cada pedido: quem só lê não escreve", async () => {
      const carla = await signIn(app, await seedPerson(app.core.database, "carla", ["viewer"]));
      const created = await createKey(carla);

      expect((await call("/api/tasks", created.key)).status).toBe(200);
      for (const [method, path] of [
        ["POST", "/api/tasks"], ["PATCH", "/api/tasks/t1"], ["POST", "/api/artifacts"], ["PATCH", "/api/artifacts/a1"],
        ["POST", "/api/projects"], ["POST", "/api/recurrences"], ["POST", "/api/agent/changes"],
        ["POST", "/api/requests/scheduled"], ["PUT", "/api/requests/r1/project"],
      ] as const) {
        expect((await call(path, created.key, { method, body: {} })).status, `${method} ${path}`).toBe(403);
      }
      expect(upstream.requests).toHaveLength(1);

      const member = await createKey(ana);
      await app.core.database.query("UPDATE user_roles SET role_key = 'viewer' WHERE user_id = $1", [ana.id]);
      expect((await call("/api/tasks", member.key, { method: "POST", body: {} })).status).toBe(403);
    });
  });

  describe("limites", () => {
    it("criar além do limite responde 429 com o tempo de espera, só para quem passou", async () => {
      const { attempts, windowSeconds } = SECURITY_POLICY.accessKeyCreationLimit;
      for (let i = 0; i < attempts; i += 1) await createKey(ana, { name: `k${i}` });

      const blocked = await call("/auth/access-keys", ana.accessToken, { method: "POST", body: { name: "a mais" } });

      expect(blocked.status).toBe(429);
      expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
      expect(Number(blocked.headers.get("retry-after"))).toBeLessThanOrEqual(windowSeconds);
      expect((await createKey(bruno)).key).toBeDefined();
    });

    it("tentativas com chave ruim passam a responder 429, e a chave válida do outro continua entrando", async () => {
      const created = await createKey(bruno);
      const { attempts } = SECURITY_POLICY.accessKeyFailedAttemptLimit;
      for (let i = 0; i < attempts; i += 1) expect((await call("/api/tasks", `${ACCESS_KEY_PREFIX}errada-${i}`)).status).toBe(401);

      const blocked = await call("/api/tasks", `${ACCESS_KEY_PREFIX}mais-uma`);

      expect(blocked.status).toBe(429);
      expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
      expect((await call("/api/tasks", created.key)).status).toBe(200);
    });
  });

  it("a chave inteira não aparece em banco, auditoria, log nem erro, e criar e revogar ficam na auditoria", async () => {
    const created = await createKey(ana);
    await call("/api/tasks", created.key);
    const forbidden = await call("/api/requests", created.key);
    await revoke(ana, created.id);
    const refused = await call("/api/tasks", created.key);
    const secret = created.key.slice(ACCESS_KEY_PREFIX.length);

    const tables = await app.core.database.query<{ name: string }>("SELECT name FROM sqlite_schema WHERE type = 'table'");
    for (const { name } of tables.rows) {
      const rows = await app.core.database.query(`SELECT * FROM ${name}`);
      expect(JSON.stringify(rows.rows), name).not.toContain(secret);
    }
    expect(JSON.stringify(app.logger.records)).not.toContain(secret);
    expect(await forbidden.text()).not.toContain(secret);
    expect(await refused.text()).not.toContain(secret);
    const audit = await app.core.database.query<{ action: string; actor_user_id: string }>(
      "SELECT action, actor_user_id FROM audit_log WHERE target_id = $1 ORDER BY created_at, action",
      [created.id],
    );
    expect(audit.rows).toEqual([
      { action: "access_key.created", actor_user_id: ana.id },
      { action: "access_key.revoked", actor_user_id: ana.id },
    ]);
  });
});
