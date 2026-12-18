import { createHmac } from "node:crypto";
import { describe, expect, test } from "vitest";
import { RUN_TOKEN_TTL_MS, signRunToken, verifyRunToken } from "./run-token";

const SECRET = "s".repeat(40);
const NOW = Date.UTC(2026, 11, 17, 12, 0, 0);

/** O formato do token: `v1.<claims em base64url>.<HMAC-SHA256 em base64url>`, montado a mao para forjar afirmacoes. */
function sign(claims: Record<string, unknown>, secret = SECRET): string {
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const mac = createHmac("sha256", secret).update(`v1.${payload}`).digest("base64url");
  return `v1.${payload}.${mac}`;
}

const claims = { userId: "u-1", runId: "run-1", projectId: "p-1", role: "organizador", exp: Math.floor(NOW / 1000) + 3600 };

describe("signRunToken", () => {
  test("e `v1.<afirmacoes em base64url>.<HMAC-SHA256 do segredo>`, com o usuario, a execucao, o projeto, o papel e a validade", () => {
    const token = signRunToken({ secret: SECRET, userId: "u-1", runId: "run-1", projectId: "p-1", role: "organizador", now: NOW });

    const [version, payload, mac] = token.split(".") as [string, string, string];
    expect(version).toBe("v1");
    expect(JSON.parse(Buffer.from(payload, "base64url").toString("utf8"))).toEqual({
      userId: "u-1",
      runId: "run-1",
      projectId: "p-1",
      role: "organizador",
      exp: Math.floor((NOW + RUN_TOKEN_TTL_MS) / 1000),
    });
    expect(mac).toBe(createHmac("sha256", SECRET).update(`v1.${payload}`).digest("base64url"));
  });

  test("o padrao cobre a execucao inteira, nao so a primeira hora: 6 h (P5)", () => {
    expect(RUN_TOKEN_TTL_MS).toBe(6 * 60 * 60 * 1000);
    const token = signRunToken({ secret: SECRET, userId: "u", runId: "r", role: "researcher", now: NOW });
    expect(JSON.parse(Buffer.from(token.split(".")[1] as string, "base64url").toString("utf8")).exp).toBe(Math.floor(NOW / 1000) + 6 * 60 * 60);
  });

  test("o projeto e opcional e sem ele a afirmacao nao o traz", () => {
    const token = signRunToken({ secret: SECRET, userId: "u-1", runId: "run-1", projectId: null, role: "researcher", now: NOW });

    const decoded = JSON.parse(Buffer.from(token.split(".")[1] as string, "base64url").toString("utf8")) as Record<string, unknown>;
    expect(decoded).not.toHaveProperty("projectId");
  });

  test("a validade e a duracao maxima da execucao, e outro segredo da outra assinatura", () => {
    const a = signRunToken({ secret: SECRET, userId: "u", runId: "r", role: "researcher", now: NOW, ttlMs: 60_000 });
    const b = signRunToken({ secret: "x".repeat(40), userId: "u", runId: "r", role: "researcher", now: NOW, ttlMs: 60_000 });

    expect(JSON.parse(Buffer.from(a.split(".")[1] as string, "base64url").toString("utf8"))).toMatchObject({ exp: Math.floor(NOW / 1000) + 60 });
    expect(a.split(".")[2]).not.toBe(b.split(".")[2]);
  });
});

describe("verifyRunToken", () => {
  test("accepts a token signed with the secret and returns what it says", () => {
    expect(verifyRunToken(sign(claims), SECRET, NOW)).toEqual(claims);
  });

  test("confere o que signRunToken assina, inclusive o papel coder", () => {
    const token = signRunToken({ secret: SECRET, userId: "u-1", runId: "run-1", projectId: "p-1", role: "coder", now: NOW });

    expect(verifyRunToken(token, SECRET, NOW)).toEqual({ userId: "u-1", runId: "run-1", projectId: "p-1", role: "coder", exp: Math.floor((NOW + RUN_TOKEN_TTL_MS) / 1000) });
  });

  test("the project is optional", () => {
    const { projectId: _projectId, ...without } = claims;
    expect(verifyRunToken(sign(without), SECRET, NOW)).toEqual(without);
  });

  test("refuses a token signed with another secret", () => {
    expect(verifyRunToken(sign(claims, "x".repeat(40)), SECRET, NOW)).toBeUndefined();
  });

  test("refuses a token whose claims were changed after signing (another user)", () => {
    const [version, , mac] = sign(claims).split(".");
    const forged = Buffer.from(JSON.stringify({ ...claims, userId: "u-2" })).toString("base64url");
    expect(verifyRunToken(`${version}.${forged}.${mac}`, SECRET, NOW)).toBeUndefined();
  });

  test("refuses an expired token, and the instant of expiry already is", () => {
    const exp = Math.floor(NOW / 1000);
    expect(verifyRunToken(sign({ ...claims, exp }), SECRET, NOW)).toBeUndefined();
    expect(verifyRunToken(sign({ ...claims, exp: exp + 1 }), SECRET, NOW)).toBeDefined();
  });

  test("refuses what is not a token, a missing secret and claims without a user or a run", () => {
    expect(verifyRunToken("", SECRET, NOW)).toBeUndefined();
    expect(verifyRunToken("lixo", SECRET, NOW)).toBeUndefined();
    expect(verifyRunToken("v1.a.b.c", SECRET, NOW)).toBeUndefined();
    expect(verifyRunToken(sign(claims), undefined, NOW)).toBeUndefined();
    expect(verifyRunToken(sign({ ...claims, userId: "" }), SECRET, NOW)).toBeUndefined();
    expect(verifyRunToken(sign({ ...claims, runId: undefined }), SECRET, NOW)).toBeUndefined();
    expect(verifyRunToken(sign({ ...claims, role: "admin" }), SECRET, NOW)).toBeUndefined();
  });
});
