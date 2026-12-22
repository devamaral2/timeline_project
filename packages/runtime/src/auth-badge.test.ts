import { generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { AUTH_BADGE_TYPE, type AuthBadgePayload, BADGE_AUDIENCES, verifyAuthBadge } from "./auth-badge";

const NOW = 1_800_000_000_000;

function keyPair(kid = "k1") {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return { kid, privateKey, keys: { publicKeyFor: async (asked: string) => (asked === kid ? publicKey.export({ format: "jwk" }) : null) } };
}
const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
const jwt = (key: { kid: string; privateKey: KeyObject }, payload: object, typ: string = AUTH_BADGE_TYPE) => {
  const input = `${part({ alg: "EdDSA", typ, kid: key.kid })}.${part(payload)}`;
  return `${input}.${sign(null, Buffer.from(input), key.privateKey).toString("base64url")}`;
};
const payload = (extra: Partial<Record<keyof AuthBadgePayload, unknown>> = {}) => ({
  sub: "user-a",
  crd: "session",
  sid: "session-1",
  adm: false,
  prm: null,
  run: null,
  mth: "GET",
  pth: "/api/tasks?from=1",
  aud: "api",
  iat: NOW / 1000,
  exp: NOW / 1000 + 30,
  jti: "j1",
  ...extra,
});

describe("o cracha que o auth assina em cada pedido repassado", () => {
  const key = keyPair();
  const verify = (token: string, request = { method: "GET", path: "/api/tasks?from=1" }, now = NOW) =>
    verifyAuthBadge(token, { keys: key.keys, audience: "api", ...request, now });

  it("devolve a identidade assinada", async () => {
    expect(await verify(jwt(key, payload()))).toEqual({
      userId: "user-a",
      credential: "session",
      sessionId: "session-1",
      admin: false,
      permission: undefined,
      runId: undefined,
    });
  });

  it("leva a execucao, a permissao do dispositivo e o papel quando o auth os assina", async () => {
    expect(await verify(jwt(key, payload({ crd: "run-token", sid: null, run: "run-1" })))).toMatchObject({ credential: "run-token", sessionId: undefined, runId: "run-1" });
    expect(await verify(jwt(key, payload({ crd: "device-key", sid: null, prm: "transcription:work" })))).toMatchObject({ permission: "transcription:work" });
    expect(await verify(jwt(key, payload({ adm: true })))).toMatchObject({ admin: true });
  });

  it.each([
    ["vencido", payload({ exp: NOW / 1000 })],
    ["emitido no futuro", payload({ iat: NOW / 1000 + 120, exp: NOW / 1000 + 150 })],
    ["de validade longa demais", payload({ exp: NOW / 1000 + 3600 })],
    ["para outra audiencia", payload({ aud: "mcp" })],
    ["sem a pessoa", payload({ sub: "" })],
    ["sem o tipo de credencial", payload({ crd: "" })],
    ["com o papel que nao e booleano", payload({ adm: "true" })],
    ["com um campo a mais", { ...payload(), email: "a@b.c" }],
    ["sem um campo", (({ run: _run, ...rest }) => rest)(payload())],
  ])("recusa um cracha %s", async (_name, claims) => {
    expect(await verify(jwt(key, claims))).toBeUndefined();
  });

  it("recusa o cracha de outro metodo ou de outro caminho, e o de outra audiencia pedida", async () => {
    const token = jwt(key, payload());
    expect(await verify(token, { method: "DELETE", path: "/api/tasks?from=1" })).toBeUndefined();
    expect(await verify(token, { method: "GET", path: "/api/artifacts?from=1" })).toBeUndefined();
    expect(await verify(token, { method: "GET", path: "/api/tasks?from=2" })).toBeUndefined();
    expect(await verifyAuthBadge(token, { keys: key.keys, audience: "mcp", method: "GET", path: "/api/tasks?from=1", now: NOW })).toBeUndefined();
  });

  it("vale ate o vencimento e aceita o relogio de quem confere atrasado dentro da folga", async () => {
    const token = jwt(key, payload());
    expect(await verify(token, undefined, NOW + 29_000)).toBeDefined();
    expect(await verify(token, undefined, NOW + 30_000)).toBeUndefined();
    expect(await verify(token, undefined, NOW - 29_000)).toBeDefined();
    expect(await verify(token, undefined, NOW - 31_000)).toBeUndefined();
  });

  it("recusa outro tipo de token, outra chave, chave desconhecida, conteudo trocado e lixo", async () => {
    for (const typ of ["at+jwt", "run+jwt", "box-request+jwt", "screen+jwt", "JWT"]) expect(await verify(jwt(key, payload(), typ)), typ).toBeUndefined();
    expect(await verify(jwt(keyPair("k1"), payload()))).toBeUndefined();
    expect(await verify(jwt(keyPair("k2"), payload()))).toBeUndefined();
    const [header, , signature] = jwt(key, payload()).split(".");
    expect(await verify(`${header}.${part(payload({ sub: "user-b" }))}.${signature}`)).toBeUndefined();
    expect(await verify("t".repeat(40))).toBeUndefined();
  });

  it("recusa tudo quando as chaves nao podem ser lidas", async () => {
    const down = { publicKeyFor: async () => { throw new Error("o auth esta fora do ar"); } };
    await expect(verifyAuthBadge(jwt(key, payload()), { keys: down, audience: "api", method: "GET", path: "/api/tasks?from=1", now: NOW })).resolves.toBeUndefined();
  });

  it("tem uma audiencia por servico que o confere", () => {
    expect(BADGE_AUDIENCES).toEqual(["api", "mcp"]);
  });
});
