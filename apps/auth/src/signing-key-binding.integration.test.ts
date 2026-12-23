import { createCipheriv, randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ScryptPasswordHasher } from "./auth-core/password/scrypt-password-hasher";
import { decryptSecret } from "./auth-core/security/key-encryption";
import { startAuth, type RunningAuth } from "./composition-root";
import { getRuntimeEnv, type RuntimeEnv } from "./config/env";
import type { AuthDatabase } from "./db/client";
import { createAuthTestDatabase, type AuthTestDatabase } from "./testing/sqlite-test-database";
import { createTestUserForFile } from "./testing/test-user";

const user = createTestUserForFile(__filename);
const password = "Integration-password-42!";

/** Como a release anterior guardava: `iv.tag.ciphertext`, sem identificador amarrado. */
function unbound(plaintext: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map((part) => part.toString("base64url")).join(".");
}

interface Tokens {
  accessToken: string;
  refreshToken: string;
}

describe("as chaves de assinatura guardadas antes de serem amarradas ao identificador", () => {
  let database: AuthTestDatabase;
  let rows: AuthDatabase;
  let env: RuntimeEnv;
  let runtime: RunningAuth | undefined;

  beforeEach(async () => {
    database = await createAuthTestDatabase();
    rows = database.open();
    await rows.query(
      "INSERT INTO users (id,email,name,password_hash,status,created_at,updated_at) VALUES ($1,$2,$3,$4,'active',$5,$5)",
      [user.id, user.email, user.name, await new ScryptPasswordHasher().hash(password), new Date()],
    );
    env = getRuntimeEnv({
      NODE_ENV: "test",
      AUTH_DATABASE_PATH: database.path,
      AUTH_WEB_APP_URL: "https://web.example.test",
      AUTH_KEY_ENCRYPTION_KEY: randomBytes(32).toString("base64url"),
    });
  });
  afterEach(async () => {
    await runtime?.close();
    runtime = undefined;
    await database.close();
  });

  const boot = async (release: RuntimeEnv = env) => {
    await runtime?.close();
    runtime = undefined;
    runtime = await startAuth(release, { port: 0, host: "127.0.0.1" });
  };
  const post = (path: string, body: unknown) =>
    fetch(`${runtime?.url}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const me = async (accessToken: string) => (await fetch(`${runtime?.url}/auth/me`, { headers: { authorization: `Bearer ${accessToken}` } })).status;
  const login = async () => (await (await post("/auth/login", { email: user.email, password })).json()) as Tokens;
  const stored = async () =>
    (await rows.query<{ kid: string; status: string; encrypted_private_key: string }>(
      "SELECT kid, status, encrypted_private_key FROM signing_keys ORDER BY status",
    )).rows;

  /** O banco como a release anterior o deixou: a chave ativa e uma em aposentadoria, no formato sem identificador. */
  async function leftByThePreviousRelease(): Promise<Tokens> {
    await boot();
    const session = await login();
    const [active] = await stored();
    const kid = active?.kid as string;
    const pem = decryptSecret(active?.encrypted_private_key as string, env.keyEncryptionKey, kid);
    await runtime?.close();
    runtime = undefined;
    await rows.query("UPDATE signing_keys SET encrypted_private_key = $2 WHERE kid = $1", [kid, unbound(pem, env.keyEncryptionKey)]);
    await rows.query(
      "INSERT INTO signing_keys (kid, status, public_jwk, encrypted_private_key, created_at, retire_after) VALUES ('antiga', 'retiring', (SELECT public_jwk FROM signing_keys WHERE kid = $1), $2, $3, $3)",
      [kid, unbound("privada antiga", env.keyEncryptionKey), new Date()],
    );
    return session;
  }

  it("sao recifradas na subida, e quem ja estava logado continua", async () => {
    const session = await leftByThePreviousRelease();
    const [active] = await stored();

    await boot();

    const keys = await stored();
    expect(keys.map((key) => [key.kid, key.status])).toEqual([[active?.kid, "active"], ["antiga", "retiring"]]);
    expect(decryptSecret(keys[1]?.encrypted_private_key as string, env.keyEncryptionKey, "antiga")).toBe("privada antiga");
    expect(await me(session.accessToken)).toBe(200);
    const refresh = await post("/auth/token/refresh", { refreshToken: session.refreshToken });
    expect(refresh.status).toBe(200);
    expect(await me(((await refresh.json()) as Tokens).accessToken)).toBe(200);
    expect(await me((await login()).accessToken)).toBe(200);
  });

  it("nada muda numa segunda subida", async () => {
    await leftByThePreviousRelease();
    await boot();
    const first = await stored();

    await boot();

    expect(await stored()).toEqual(first);
  });

  it("com a chave ativa que nao abre, a subida falha e nada e gravado", async () => {
    await leftByThePreviousRelease();
    const before = await stored();

    await expect(boot({ ...env, keyEncryptionKey: randomBytes(32) })).rejects.toThrow(/AUTH_KEY_ENCRYPTION_KEY/);

    expect(await stored()).toEqual(before);
  });

  it("a chave ativa no formato antigo nao e aceita quando alguma linha ja esta no formato atual", async () => {
    await leftByThePreviousRelease();
    await boot();
    const [active] = await stored();
    const pem = decryptSecret(active?.encrypted_private_key as string, env.keyEncryptionKey, active?.kid as string);
    await rows.query("UPDATE signing_keys SET encrypted_private_key = $2 WHERE kid = $1", [active?.kid, unbound(pem, env.keyEncryptionKey)]);

    await expect(boot()).rejects.toThrow(/voltou ao formato antigo/);
  });

  it("uma chave em aposentadoria que nao abre fica como esta: so a publica dela e usada", async () => {
    await leftByThePreviousRelease();
    const unreadable = unbound("de outra KEK", randomBytes(32));
    await rows.query("UPDATE signing_keys SET encrypted_private_key = $1 WHERE kid = 'antiga'", [unreadable]);

    await boot();
    // A linha que ficou no formato antigo nao pode impedir a subida seguinte.
    await boot();

    expect((await stored())[1]?.encrypted_private_key).toBe(unreadable);
    expect(await me((await login()).accessToken)).toBe(200);
  });
});
