import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ScryptPasswordHasher } from "./auth-core/password/scrypt-password-hasher";
import { startAuth, type RunningAuth } from "./composition-root";
import { getRuntimeEnv, type RuntimeEnv } from "./config/env";
import { createAuthTestDatabase, type AuthTestDatabase } from "./testing/sqlite-test-database";
import { createTestUserForFile } from "./testing/test-user";

const user = createTestUserForFile(__filename);
const password = "Integration-password-42!";

interface Tokens {
  accessToken: string;
  refreshToken: string;
}

describe("a session opened before the issuer and audience became constants", () => {
  let database: AuthTestDatabase;
  let runtime: RunningAuth;
  let previous: Tokens;

  const post = (path: string, body: unknown) =>
    fetch(`${runtime.url}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const me = (accessToken: string) => fetch(`${runtime.url}/auth/me`, { headers: { authorization: `Bearer ${accessToken}` } });

  beforeAll(async () => {
    database = await createAuthTestDatabase();
    const now = new Date();
    await database.open().query(
      "INSERT INTO users (id,email,name,password_hash,status,created_at,updated_at) VALUES ($1,$2,$3,$4,'active',$5,$5)",
      [user.id, user.email, user.name, await new ScryptPasswordHasher().hash(password), now],
    );
    const env: RuntimeEnv = getRuntimeEnv({
      NODE_ENV: "test",
      AUTH_DATABASE_PATH: database.path,
      AUTH_WEB_APP_URL: "https://web.example.test",
      AUTH_KEY_ENCRYPTION_KEY: randomBytes(32).toString("base64url"),
      AUTH_INTERNAL_SERVICE_KEY: "test-internal-service-key-32-bytes",
    });
    const start = (release: RuntimeEnv) => startAuth(release, { port: 0, host: "127.0.0.1" });

    // A release anterior: o emissor era o endereco publico do auth.
    runtime = await start({ ...env, issuer: "https://auth.example.test", audience: "braid-api" });
    const login = await post("/auth/login", { email: user.email, password });
    previous = (await login.json()) as Tokens;
    expect((await me(previous.accessToken)).status).toBe(200);
    await runtime.close();

    runtime = await start(env);
  });

  afterAll(async () => {
    await runtime?.close();
    await database?.close();
  });

  it("refuses the previous access token, renews without a new login and accepts the new one", async () => {
    expect((await me(previous.accessToken)).status).toBe(401);

    const refresh = await post("/auth/token/refresh", { refreshToken: previous.refreshToken });
    expect(refresh.status).toBe(200);
    const renewed = (await refresh.json()) as Tokens;
    expect((await me(renewed.accessToken)).status).toBe(200);
  });
});
