import { createAuthPublicKeys, jwksFetcher, verifyAuthRunToken } from "@repo/runtime/auth-run-token";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRunStopNotice } from "./run-stop-notice";
import { createRunTokenIssuer, RunTokenRefusedError } from "./run-token-issuer";

/**
 * O cliente do worker com um auth de verdade (ADR 0061): o processo do auth inteiro, na porta interna dele. O auth e importado por
 * um caminho que o TypeScript nao segue: o worker nao depende do codigo do auth, so fala com ele por HTTP.
 */
const AUTH_ROOT = resolve(__dirname, "../../../../auth/src/composition-root.ts");
const AUTH_ENV = resolve(__dirname, "../../../../auth/src/config/env.ts");

interface Auth {
  url: string;
  internalUrl?: string;
  core: { database: { query(text: string, values?: readonly unknown[]): Promise<unknown> } };
  close(): Promise<void>;
}

describe("o worker pede o token por execucao ao auth", () => {
  const directory = mkdtempSync(join(tmpdir(), "run-token-"));
  let auth: Auth;

  beforeAll(async () => {
    const { startAuth } = (await import(AUTH_ROOT)) as { startAuth(env: unknown, options: object): Promise<Auth> };
    const { getRuntimeEnv } = (await import(AUTH_ENV)) as { getRuntimeEnv(source: Record<string, string>): unknown };
    const env = getRuntimeEnv({
      NODE_ENV: "test",
      AUTH_DATABASE_PATH: join(directory, "auth.sqlite"),
      AUTH_WEB_APP_URL: "https://web.example.test",
      AUTH_KEY_ENCRYPTION_KEY: randomBytes(32).toString("base64url"),
    });
    auth = await startAuth(env, { port: 0, internalPort: 0, host: "127.0.0.1" });
    await auth.core.database.query(
      "INSERT INTO users (id,email,name,password_hash,status,created_at,updated_at) VALUES ('pessoa-1','pessoa@example.test','Pessoa','sem-login','active',strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
    );
  });

  afterAll(async () => {
    await auth?.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it("recebe um token que a chave publica confere, outro antes do vencimento, e o motivo proprio quando a pessoa e suspensa", async () => {
    let now = Date.now();
    const timers: { ms: number; run: () => void }[] = [];
    const issuer = createRunTokenIssuer({
      url: auth.internalUrl as string,
      now: () => now,
      setTimer: (run, ms) => {
        const timer = { ms, run };
        timers.push(timer);
        return () => undefined;
      },
    });
    const keys = createAuthPublicKeys({ fetchJwks: jwksFetcher(`${auth.url}/.well-known/jwks.json`) });
    const verify = (token: string) => verifyAuthRunToken(token, { keys, destination: "app-mcp" });
    const lease = issuer.lease({ userId: "pessoa-1", runId: "run-1", projectId: "projeto-1", role: "coder", destination: "app-mcp" });

    const first = await lease.token();
    await expect(verify(first)).resolves.toMatchObject({ userId: "pessoa-1", runId: "run-1", projectId: "projeto-1", role: "coder" });

    // A renovacao esta armada para antes do fim: dispara-la entrega outro token.
    const renewal = timers.at(-1) as { ms: number; run: () => void };
    expect(renewal.ms).toBeLessThan(600_000);
    now += renewal.ms;
    renewal.run();
    await expect.poll(() => lease.token()).not.toBe(first);
    await expect(verify(await lease.token())).resolves.toMatchObject({ runId: "run-1" });

    await auth.core.database.query("UPDATE users SET status = 'suspended' WHERE id = 'pessoa-1'");
    (timers.at(-1) as { run: () => void }).run();
    await expect.poll(() => lease.refused.aborted).toBe(true);
    await expect(lease.token()).rejects.toBeInstanceOf(RunTokenRefusedError);
    lease.close();
  });

  it("o aviso de que a execucao parou faz o gateway recusar o token dela", async () => {
    await auth.core.database.query("UPDATE users SET status = 'active' WHERE id = 'pessoa-1'");
    const lease = createRunTokenIssuer({ url: auth.internalUrl as string }).lease({
      userId: "pessoa-1",
      runId: "run-parada",
      projectId: null,
      role: "organizador",
      destination: "app-mcp",
    });
    const token = await lease.token();
    lease.close();
    const status = async () => (await fetch(`${auth.url}/api/tasks/tracked`, { headers: { authorization: `Bearer ${token}` } })).status;
    // Antes do aviso o token passa da identificacao (a pessoa nao tem papel: 403).
    expect(await status()).toBe(403);

    const warnings: string[] = [];
    const notify = createRunStopNotice({ url: auth.internalUrl as string, warn: (message) => warnings.push(message) });
    await notify({ userId: "pessoa-1", runId: "run-parada", resumable: false });

    expect(warnings).toEqual([]);
    expect(await status()).toBe(401);
  });
});
