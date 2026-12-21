import { generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { AUTH_BOX_REQUEST_TYPE, type AuthBoxRequestPayload, BOX_REQUEST_AUDIENCE, verifyAuthBoxRequest } from "./auth-box-request";

const NOW = 1_800_000_000_000;

function keyPair(kid = "k1") {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return { kid, privateKey, keys: { publicKeyFor: async (asked: string) => (asked === kid ? publicKey.export({ format: "jwk" }) : null) } };
}
const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
const jwt = (key: { kid: string; privateKey: KeyObject }, payload: object, typ: string = AUTH_BOX_REQUEST_TYPE) => {
  const input = `${part({ alg: "EdDSA", typ, kid: key.kid })}.${part(payload)}`;
  return `${input}.${sign(null, Buffer.from(input), key.privateKey).toString("base64url")}`;
};
const payload = (extra: Partial<Record<keyof AuthBoxRequestPayload, unknown>> = {}) => ({
  sub: "user-a",
  op: "wake",
  aud: BOX_REQUEST_AUDIENCE,
  iat: NOW / 1000,
  exp: NOW / 1000 + 60,
  jti: "j1",
  ...extra,
});

describe("o pedido de computador assinado pelo auth", () => {
  const key = keyPair();
  const verify = (token: string, now = NOW) => verifyAuthBoxRequest(token, { keys: key.keys, now });

  it("devolve a pessoa e a operacao assinadas", async () => {
    expect(await verify(jwt(key, payload()))).toEqual({ userId: "user-a", operation: "wake" });
  });

  it.each([
    ["vencido", payload({ exp: NOW / 1000 })],
    ["emitido no futuro", payload({ iat: NOW / 1000 + 120, exp: NOW / 1000 + 180 })],
    ["de validade longa demais", payload({ exp: NOW / 1000 + 3600 })],
    ["para outro destino", payload({ aud: "computer" })],
    ["de uma operacao que nao existe", payload({ op: "list" })],
    ["sem a pessoa", payload({ sub: "" })],
    ["com um campo a mais", { ...payload(), role: "coder" }],
  ])("recusa um pedido %s", async (_name, claims) => {
    expect(await verify(jwt(key, claims))).toBeUndefined();
  });

  it("recusa outro tipo de token, outra chave, chave desconhecida, conteudo trocado e lixo", async () => {
    for (const typ of ["at+jwt", "run+jwt", "JWT"]) expect(await verify(jwt(key, payload(), typ)), typ).toBeUndefined();
    expect(await verify(jwt(keyPair("k1"), payload()))).toBeUndefined();
    expect(await verify(jwt(keyPair("k2"), payload()))).toBeUndefined();
    const [header, , signature] = jwt(key, payload()).split(".");
    expect(await verify(`${header}.${part(payload({ sub: "user-b" }))}.${signature}`)).toBeUndefined();
    expect(await verify("t".repeat(40))).toBeUndefined();
  });
});
