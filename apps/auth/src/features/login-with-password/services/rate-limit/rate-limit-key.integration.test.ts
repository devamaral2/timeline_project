import { randomBytes } from "node:crypto";
import { afterEach, expect, it } from "vitest";
import { createTestApp, type TestApp } from "../../../../testing/create-test-app";
import { createAuthTestDatabase, type AuthTestDatabase } from "../../../../testing/sqlite-test-database";
import { deriveRateLimitKey, rateLimitSubjectHash } from "./rate-limit-key";

let database: AuthTestDatabase | undefined;
let app: TestApp | undefined;
afterEach(async () => {
  await app?.close();
  await database?.close();
  app = undefined;
  database = undefined;
});

it("o auth montado marca os baldes com uma chave derivada, e nao com a chave que cifra", async () => {
  const key = randomBytes(32);
  database = await createAuthTestDatabase();
  app = await createTestApp({ AUTH_DATABASE_PATH: database.path, AUTH_KEY_ENCRYPTION_KEY: key.toString("base64url") });

  await fetch(`${app.url}/auth/token/refresh`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ refreshToken: "nao-existe" }),
  });

  const buckets = await database.open().query<{ subject_hash: string }>("SELECT subject_hash FROM rate_limit_buckets WHERE scope = 'token_refresh'");
  expect(buckets.rows.map((row) => row.subject_hash)).toEqual([rateLimitSubjectHash(deriveRateLimitKey(key), "token_refresh", "127.0.0.1")]);
});
