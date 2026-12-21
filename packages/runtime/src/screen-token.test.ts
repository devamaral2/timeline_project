import { generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import { describe, expect, test } from "vitest";
import { createAuthPublicKeys, verifyAuthRunToken } from "./auth-run-token";
import { verifyAuthBoxRequest } from "./auth-box-request";
import { SCREEN_TOKEN_TTL_SECONDS, type ScreenTokenPayload, verifyScreenToken } from "./screen-token";
import { userBoxId } from "./user-box";

const NOW = Date.UTC(2026, 11, 21, 12);
const IAT = NOW / 1000;

const pair = () => generateKeyPairSync("ed25519");
const auth = pair();
const keys = createAuthPublicKeys({ fetchJwks: async () => ({ keys: [{ ...auth.publicKey.export({ format: "jwk" }), kid: "k1" }] }) });

const payload: ScreenTokenPayload = { sub: "user-a", cmp: userBoxId("user-a"), aud: "screen", iat: IAT, exp: IAT + SCREEN_TOKEN_TTL_SECONDS, jti: "j-1" };

function token(overrides: Record<string, unknown> = {}, options: { typ?: string; key?: KeyObject; kid?: string } = {}): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const input = `${part({ alg: "EdDSA", typ: options.typ ?? "screen+jwt", kid: options.kid ?? "k1" })}.${part({ ...payload, ...overrides })}`;
  return `${input}.${sign(null, Buffer.from(input), options.key ?? auth.privateKey).toString("base64url")}`;
}

const verify = (value: string, now = NOW) => verifyScreenToken(value, { keys, now });

describe("a credencial da tela que o auth assina (ADR 0065)", () => {
  test("diz a pessoa e o computador dela", async () => {
    await expect(verify(token())).resolves.toEqual({ userId: "user-a", computerId: userBoxId("user-a") });
  });

  test.each([
    ["vencida", token({ iat: IAT - 120, exp: IAT - 60 })],
    ["de outra finalidade", token({ aud: "computer" })],
    ["de validade maior que a de uma abertura", token({ exp: IAT + SCREEN_TOKEN_TTL_SECONDS + 1 })],
    ["emitida no futuro", token({ iat: IAT + 120, exp: IAT + 150 })],
    ["com o typ do token por execucao", token({}, { typ: "run+jwt" })],
    ["com o typ da sessao", token({}, { typ: "at+jwt" })],
    ["sem computador", token({ cmp: "" })],
    ["sem pessoa", token({ sub: "" })],
    ["com um campo a mais", token({ role: "coder" })],
    ["assinada por outra chave", token({}, { key: pair().privateKey })],
    ["de chave que o auth nao publica", token({}, { kid: "outra" })],
    ["que nao e um token", "isto.nao.e"],
  ])("recusa a %s", async (_name, value) => {
    await expect(verify(value)).resolves.toBeUndefined();
  });

  test("vale ate vencer, sem folga", async () => {
    await expect(verify(token(), NOW + (SCREEN_TOKEN_TTL_SECONDS - 1) * 1000)).resolves.toBeDefined();
    await expect(verify(token(), NOW + SCREEN_TOKEN_TTL_SECONDS * 1000)).resolves.toBeUndefined();
  });

  test("uma credencial de tela nao passa por token de execucao nem por pedido de computador", async () => {
    await expect(verifyAuthRunToken(token(), { keys, destination: "computer", now: NOW })).resolves.toBeUndefined();
    await expect(verifyAuthBoxRequest(token(), { keys, now: NOW })).resolves.toBeUndefined();
  });
});
