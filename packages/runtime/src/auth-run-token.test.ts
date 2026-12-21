import { generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { type AuthPublicKeys, createAuthPublicKeys, verifyAuthRunToken } from "./auth-run-token";
import { signRunToken, verifyRunToken } from "./run-token";

const NOW = 1_800_000_000_000;
const AT = Math.floor(NOW / 1000);

function keyPair(kid: string) {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return { kid, privateKey, jwk: { ...publicKey.export({ format: "jwk" }), kid, use: "sig", alg: "EdDSA" } };
}

const current = keyPair("chave-1");
const other = keyPair("chave-1");

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

const payload = { sub: "pessoa-1", run: "run-1", role: "coder", prj: "projeto-1", aud: "app-mcp", iat: AT, exp: AT + 600, jti: "j-1" };
const header = { alg: "EdDSA", typ: "run+jwt", kid: "chave-1" };

function token(claims: object = payload, head: object = header, privateKey: KeyObject = current.privateKey): string {
  const input = `${encode(head)}.${encode(claims)}`;
  return `${input}.${sign(null, Buffer.from(input), privateKey).toString("base64url")}`;
}

const keys: AuthPublicKeys = { publicKeyFor: async (kid) => (kid === current.kid ? current.jwk : null) };
const verify = (value: string, destination: "app-mcp" | "computer" = "app-mcp", now = NOW) =>
  verifyAuthRunToken(value, { keys, destination, now });

describe("conferencia do token por execucao do auth", () => {
  it("devolve a pessoa, a execucao, o papel, o projeto e o destino", async () => {
    await expect(verify(token())).resolves.toEqual({
      userId: "pessoa-1",
      runId: "run-1",
      projectId: "projeto-1",
      role: "coder",
      destination: "app-mcp",
      exp: AT + 600,
    });
  });

  it("aceita uma execucao sem projeto", async () => {
    await expect(verify(token({ ...payload, prj: null }))).resolves.not.toHaveProperty("projectId");
  });

  it("recusa a assinatura de outra chave", async () => {
    await expect(verify(token(payload, header, other.privateKey))).resolves.toBeUndefined();
    await expect(verify(token(payload, { ...header, kid: "desconhecida" }))).resolves.toBeUndefined();
  });

  it("recusa conteudo trocado depois de assinar", async () => {
    const [head, , signature] = token().split(".");
    await expect(verify(`${head}.${encode({ ...payload, sub: "pessoa-2" })}.${signature}`)).resolves.toBeUndefined();
  });

  it("recusa token vencido", async () => {
    await expect(verify(token(), "app-mcp", (AT + 600) * 1000)).resolves.toBeUndefined();
    await expect(verify(token(), "app-mcp", (AT + 599) * 1000)).resolves.toBeDefined();
  });

  it("recusa outro destino", async () => {
    await expect(verify(token(), "computer")).resolves.toBeUndefined();
    await expect(verify(token({ ...payload, aud: "timeline-api" }))).resolves.toBeUndefined();
  });

  it.each(["at+jwt", "JWT"])("recusa o tipo %s", async (typ) => {
    await expect(verify(token(payload, { ...header, typ }))).resolves.toBeUndefined();
  });

  it.each(Object.keys(payload))("recusa o conteudo sem %s", async (field) => {
    const { [field as keyof typeof payload]: _removed, ...rest } = payload;
    await expect(verify(token(rest))).resolves.toBeUndefined();
  });

  it("recusa campo a mais, no conteudo e no cabecalho", async () => {
    await expect(verify(token({ ...payload, admin: true }))).resolves.toBeUndefined();
    await expect(verify(token(payload, { ...header, jwk: current.jwk }))).resolves.toBeUndefined();
  });

  it.each([
    { role: "root" },
    { sub: "" },
    { run: 1 },
    { prj: "" },
    { exp: String(AT + 600) },
    { iat: AT + 3600, exp: AT + 4200 },
  ])("recusa o valor invalido %o", async (wrong) => {
    await expect(verify(token({ ...payload, ...wrong }))).resolves.toBeUndefined();
  });

  it("recusa o que nao e token, inclusive o token HMAC do worker", async () => {
    const hmac = signRunToken({ secret: "s".repeat(32), userId: "pessoa-1", runId: "run-1", role: "coder", now: NOW });
    for (const value of ["", "a.b", "a.b.c", `${token()}x`, hmac]) await expect(verify(value)).resolves.toBeUndefined();
    expect(verifyRunToken(token(), "s".repeat(32), NOW)).toBeUndefined();
  });
});

describe("chaves publicas do auth", () => {
  function source(initial = [current]) {
    const state = { published: initial, fetches: 0, clock: 0, down: false };
    const publicKeys = createAuthPublicKeys({
      fetchJwks: async () => {
        state.fetches += 1;
        if (state.down) throw new Error("fora do ar");
        return { keys: state.published.map((key) => key.jwk) };
      },
      minRefetchMs: 5_000,
      now: () => state.clock,
    });
    const check = (value: string) => verifyAuthRunToken(value, { keys: publicKeys, destination: "app-mcp", now: NOW });
    return { state, check };
  }

  it("guarda as chaves: varias conferencias fazem uma busca", async () => {
    const { state, check } = source();
    await Promise.all([check(token()), check(token())]);
    await check(token());
    expect(state.fetches).toBe(1);
  });

  it("busca de novo quando aparece uma chave desconhecida, com intervalo minimo", async () => {
    const { state, check } = source();
    await check(token());
    const next = keyPair("chave-2");
    const rotated = token(payload, { ...header, kid: next.kid }, next.privateKey);
    state.published = [current, next];

    await expect(check(rotated)).resolves.toBeUndefined();
    expect(state.fetches).toBe(1);

    state.clock = 5_000;
    await expect(check(rotated)).resolves.toMatchObject({ userId: "pessoa-1" });
    await expect(check(token())).resolves.toBeDefined();
    expect(state.fetches).toBe(2);
  });

  it("uma busca que falha mantem as chaves que ja estavam", async () => {
    const { state, check } = source();
    await check(token());
    state.down = true;
    state.clock = 5_000;
    await expect(check(token(payload, { ...header, kid: "outra" }))).resolves.toBeUndefined();
    await expect(check(token())).resolves.toBeDefined();
  });
});
