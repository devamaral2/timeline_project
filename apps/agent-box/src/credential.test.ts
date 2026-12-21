import { generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AUTH_RUN_TOKEN_TYPE, createAuthPublicKeys } from "@repo/runtime/auth-run-token";
import { signRunToken } from "@repo/runtime/run-token";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Box } from "./box/box";
import { createAgentBox } from "./server";

/**
 * A credencial do box (ADR 0061): o token por execucao que o auth assina, de destino `computer`, conferido pela chave publica do
 * JWKS dele. O token antigo (HMAC, do segredo do box) segue valendo ate o ticket que o tira.
 */
const SECRET = "s".repeat(40);
const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** Um auth de mentira: a chave de assinatura atual, o JWKS das que ja publicou e a troca de chave. */
function fakeAuth() {
  const published: object[] = [];
  let current!: { kid: string; privateKey: KeyObject };
  const rotate = () => {
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    current = { kid: `k${published.length + 1}`, privateKey };
    published.push({ ...publicKey.export({ format: "jwk" }), kid: current.kid });
  };
  rotate();
  const jwt = (payload: object, typ: string, key = current) => {
    const input = `${part({ alg: "EdDSA", typ, kid: key.kid })}.${part(payload)}`;
    return `${input}.${sign(null, Buffer.from(input), key.privateKey).toString("base64url")}`;
  };
  return {
    rotate,
    jwt,
    jwks: async () => ({ keys: [...published] }),
    token(claims: { sub?: string; run?: string; role?: string; aud?: string; exp?: number; typ?: string; key?: { kid: string; privateKey: KeyObject } } = {}) {
      const now = Math.floor(Date.now() / 1000);
      const payload = {
        sub: claims.sub ?? "u-1",
        run: claims.run ?? "run-1",
        role: claims.role ?? "coder",
        prj: "proj-a",
        aud: claims.aud ?? "computer",
        iat: now - 1,
        exp: claims.exp ?? now + 600,
        jti: "j",
      };
      return jwt(payload, claims.typ ?? AUTH_RUN_TOKEN_TYPE, claims.key ?? current);
    },
  };
}

let root: string;
const open: (() => Promise<unknown>)[] = [];
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "agent-box-cred-")));
});
afterEach(async () => {
  for (const close of open.splice(0)) await close();
  await rm(root, { recursive: true, force: true });
});

/** Um box de verdade, com o relogio das chaves na mao do teste (a busca do JWKS respeita um intervalo minimo). */
async function start(auth: ReturnType<typeof fakeAuth>, options: { owner?: string; folder?: string; clock?: { value: number }; secret?: string } = {}) {
  const box = new Box({ workspaceRoot: join(root, options.folder ?? "workspace"), idleMs: 60_000, maxRuns: 4 });
  await box.init();
  const clock = options.clock ?? { value: Date.now() };
  const service = createAgentBox({
    box,
    ownerUserId: options.owner ?? "u-1",
    authKeys: createAuthPublicKeys({ fetchJwks: auth.jwks, now: () => clock.value }),
    ...(options.secret ? { tokenSecret: options.secret } : {}),
  });
  const url = `http://127.0.0.1:${await service.listen()}`;
  const close = async () => {
    await service.close();
    await box.cancelRun("run-1", "proj-a");
  };
  open.push(close);
  return { url, close };
}

async function call(url: string, token: string, name: string, args: Record<string, unknown> = {}) {
  const response = await fetch(`${url}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  if (response.status !== 200) return { status: response.status, text: await response.text(), isError: true };
  const body = (await response.json()) as { result?: { content: { text?: string }[]; isError?: boolean } };
  return { status: 200, text: (body.result?.content ?? []).map((block) => block.text ?? "").join(""), isError: body.result?.isError === true };
}
const release = (url: string, token: string) => fetch(`${url}/v1/runs/self/release`, { method: "POST", headers: { authorization: `Bearer ${token}` } });

// Cada caso sobe um box de verdade: com a maquina carregada passa dos 5 s.
describe("o token do auth no box", () => {
  it("o do dono, papel coder e destino computer, le, escreve e roda comando", async () => {
    const auth = fakeAuth();
    const { url } = await start(auth);
    const token = auth.token();

    expect((await call(url, token, "write", { path: "oi.txt", content: "ola" })).isError).toBe(false);
    expect((await call(url, token, "read", { path: "oi.txt" })).text).toContain("ola");
    expect(await call(url, token, "bash", { command: "cat oi.txt" })).toMatchObject({ isError: false, text: expect.stringContaining("ola") });
    expect((await release(url, token)).status).toBe(200);
  });

  it.each([
    ["vencido", 401, (auth: ReturnType<typeof fakeAuth>) => auth.token({ exp: Math.floor(Date.now() / 1000) })],
    ["de destino MCP do app", 401, (auth: ReturnType<typeof fakeAuth>) => auth.token({ aud: "app-mcp" })],
    ["de outro papel", 403, (auth: ReturnType<typeof fakeAuth>) => auth.token({ role: "researcher" })],
    ["de sessao", 401, (auth: ReturnType<typeof fakeAuth>) => auth.jwt({ sub: "u-1", sid: "s", aud: "computer", exp: 9_999_999_999 }, "at+jwt")],
    ["assinado por outra chave", 401, (auth: ReturnType<typeof fakeAuth>) => auth.token({ key: { kid: "k1", privateKey: generateKeyPairSync("ed25519").privateKey } })],
  ])("recusa um token %s (%i)", async (_name, status, token) => {
    const auth = fakeAuth();
    const { url } = await start(auth);

    expect((await call(url, token(auth), "ls")).status).toBe(status);
    expect((await release(url, token(auth))).status).toBe(status);
  });

  it("duas pessoas e dois boxes: o token de uma e recusado no box da outra", async () => {
    const auth = fakeAuth();
    const ana = await start(auth, { owner: "ana", folder: "ana" });
    const bia = await start(auth, { owner: "bia", folder: "bia" });

    expect((await call(ana.url, auth.token({ sub: "ana" }), "write", { path: "a.txt", content: "de ana" })).isError).toBe(false);
    expect((await call(bia.url, auth.token({ sub: "bia" }), "write", { path: "b.txt", content: "de bia" })).isError).toBe(false);
    for (const [url, other] of [[ana.url, "bia"], [bia.url, "ana"]] as const) {
      const refused = await call(url, auth.token({ sub: other }), "ls");
      expect(refused.status).toBe(403);
      expect(refused.text).toContain("not_the_owner");
    }
  });

  it("depois de trocar a chave do auth, o box no ar e o que estava pausado aceitam os tokens novos, com os arquivos", async () => {
    const auth = fakeAuth();
    const clock = { value: Date.now() };
    const running = await start(auth, { clock });
    const paused = await start(auth, { folder: "paused" });
    expect((await call(running.url, auth.token(), "write", { path: "antes.txt", content: "do no ar" })).isError).toBe(false);
    expect((await call(paused.url, auth.token(), "write", { path: "antes.txt", content: "do pausado" })).isError).toBe(false);
    await release(paused.url, auth.token());
    // Pausar e apagar o processo; o volume fica.
    await paused.close();
    open.splice(open.indexOf(paused.close), 1);

    auth.rotate();
    clock.value += 10_000;
    const woken = await start(auth, { folder: "paused" });

    expect((await call(running.url, auth.token(), "read", { path: "antes.txt" })).text).toContain("do no ar");
    expect((await call(woken.url, auth.token(), "read", { path: "antes.txt" })).text).toContain("do pausado");
  });

  it("o token antigo do segredo do box segue valendo junto (ate ele sair), e um box sem segredo nao o aceita", async () => {
    const auth = fakeAuth();
    const both = await start(auth, { secret: SECRET, folder: "both" });
    const onlyAuth = await start(auth, { folder: "only-auth" });
    const old = signRunToken({ secret: SECRET, userId: "u-1", runId: "run-1", projectId: "proj-a", role: "coder" });

    expect((await call(both.url, old, "ls")).status).toBe(200);
    expect((await call(both.url, auth.token(), "ls")).status).toBe(200);
    expect((await call(onlyAuth.url, old, "ls")).status).toBe(401);
  });
}, 30_000);
