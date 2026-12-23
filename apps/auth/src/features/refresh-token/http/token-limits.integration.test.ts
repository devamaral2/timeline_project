import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { randomUUID } from "node:crypto";
import { SHARE_TOKEN_HEADER } from "@repo/contracts/share-link";
import { PostgresInviteRepository } from "../../../auth-core/persistence/postgres-invite.repository";
import { ScryptPasswordHasher } from "../../../auth-core/password/scrypt-password-hasher";
import { generateSecretToken, hashSecretToken } from "../../../auth-core/security/secret-token";
import { ANONYMOUS_CONTEXT } from "../../../common/request-context";
import type { AuthDatabase } from "../../../db/client";
import { createTestApp, type TestApp } from "../../../testing/create-test-app";
import { createAuthTestDatabase, type AuthTestDatabase } from "../../../testing/sqlite-test-database";

const password = "Integration-password-42!";

/**
 * Renovacao, convite e link da agenda (ADR 0083): a falha conta por endereco, e passado o limite responde 429 com a espera.
 * O token que vale continua passando, do mesmo endereco.
 */
describe("limites de quem apresenta um token", () => {
  let database: AuthTestDatabase;
  let app: TestApp;
  let admin: AuthDatabase;
  let email: string;

  beforeAll(async () => {
    database = await createAuthTestDatabase();
    admin = database.open();
    const id = randomUUID();
    email = `${id}@example.test`;
    await admin.query(
      "INSERT INTO users (id,email,name,password_hash,status,created_at,updated_at) VALUES ($1,$2,'Ana',$3,'active',$4,$4)",
      [id, email, await new ScryptPasswordHasher().hash(password), new Date()],
    );
    app = await createTestApp({ AUTH_DATABASE_PATH: database.path, AUTH_TRUSTED_PROXIES: "127.0.0.1" });
    await app.core.signingKeyService.ensureActive(new Date(), {
      correlationId: "limits", actorUserId: null, action: "key.created", targetType: "signing_key", targetId: null,
      result: "succeeded", reason: null, metadata: {}, context: ANONYMOUS_CONTEXT, occurredAt: new Date(),
    });
  });

  afterAll(async () => {
    await app?.close();
    await database?.close();
  });

  const post = (path: string, from: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${app.url}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": from, ...headers },
      body: JSON.stringify(body),
    });

  async function session(from: string): Promise<{ accessToken: string; refreshToken: string }> {
    const response = await post("/auth/login", from, { email, password });
    expect(response.status).toBe(201);
    return (await response.json()) as { accessToken: string; refreshToken: string };
  }

  async function invite(): Promise<string> {
    const token = generateSecretToken();
    const userId = randomUUID();
    const now = new Date();
    const outcome = await new PostgresInviteRepository(admin).createPendingUserWithAccessAndInvite({
      userId,
      email: `${userId}@example.test`,
      name: "Bia",
      roleKeys: ["member"],
      directPermissions: [],
      invite: { id: randomUUID(), tokenHash: hashSecretToken(token), expiresAt: new Date(now.getTime() + 3_600_000) },
      issuerUserId: null as unknown as string,
      now,
      auditEvents: [{
        correlationId: "limits-invite", actorUserId: null, action: "invite.created", targetType: "user", targetId: userId,
        result: "succeeded", reason: null, metadata: {}, context: ANONYMOUS_CONTEXT, occurredAt: now,
      }],
    });
    expect(outcome.kind).toBe("created");
    return token;
  }

  /** `times` pedidos com o mesmo corpo; devolve o ultimo. */
  async function repeat(times: number, send: () => Promise<Response>): Promise<Response> {
    let last = await send();
    for (let attempt = 1; attempt < times; attempt += 1) last = await send();
    return last;
  }

  async function expectLimited(response: Response): Promise<void> {
    expect(response.status).toBe(429);
    expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
  }

  test.each([
    ["renovacao", "/auth/token/refresh", { refreshToken: "nao-existe" }, "203.0.113.10"],
    ["abrir convite", "/auth/invites/inspect", { token: "nao-existe" }, "203.0.113.11"],
    ["aceitar convite", "/auth/invites/accept", { token: "nao-existe", password }, "203.0.113.12"],
    ["link da agenda", "/auth/share-link/resolve", { token: "nao-existe" }, "203.0.113.13"],
  ])("%s: 30 recusas no mesmo endereco, e a 31a responde 429 so para ele", async (_label, path, body, from) => {
    expect((await repeat(30, () => post(path, from, body))).status).toBe(401);
    await expectLimited(await post(path, from, body));
    expect((await post(path, "203.0.113.99", body)).status).toBe(401);
  });

  test("quem tem um refresh que vale renova do endereco que passou do limite", async () => {
    const from = "203.0.113.20";
    const { refreshToken } = await session(from);
    await repeat(31, () => post("/auth/token/refresh", from, { refreshToken: "nao-existe" }));

    expect((await post("/auth/token/refresh", from, { refreshToken })).status).toBe(200);
  });

  test("um convite que vale abre do endereco que passou do limite, e conta as proprias tentativas de aceite", async () => {
    const from = "203.0.113.21";
    const token = await invite();
    await repeat(31, () => post("/auth/invites/inspect", from, { token: "nao-existe" }));
    expect((await post("/auth/invites/inspect", from, { token })).status).toBe(201);

    // Senha fraca: cada tentativa confere a lista de vazadas antes de recusar.
    expect((await repeat(30, () => post("/auth/invites/accept", from, { token, password: "curta" }))).status).toBe(422);
    await expectLimited(await post("/auth/invites/accept", "203.0.113.22", { token, password }));
    expect((await post("/auth/invites/accept", from, { token: await invite(), password })).status).toBe(201);
  });

  test("o link da agenda tem o mesmo limite pelo gateway, e o que vale continua abrindo", async () => {
    const from = "203.0.113.23";
    const { accessToken } = await session(from);
    const created = await fetch(`${app.url}/auth/share-link`, { method: "POST", headers: { authorization: `Bearer ${accessToken}` } });
    const { token } = (await created.json()) as { token: string };
    const read = (shared: string) => fetch(`${app.url}/api/tasks`, { headers: { "cf-connecting-ip": from, [SHARE_TOKEN_HEADER]: shared } });

    expect((await repeat(30, () => read("nao-existe"))).status).toBe(401);
    await expectLimited(await read("nao-existe"));
    await expectLimited(await post("/auth/share-link/resolve", from, { token: "nao-existe" }));
    expect((await post("/auth/share-link/resolve", from, { token })).status).toBe(200);
  });
});
