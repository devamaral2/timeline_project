import { createHmac } from "node:crypto";
import { describe, expect, test } from "vitest";
import { verifyRunToken } from "./run-token";

const SECRET = "s".repeat(40);
const NOW = Date.UTC(2026, 11, 17, 12, 0, 0);

/** O formato do token (o do worker, `apps/worker/.../run-token.ts`): `v1.<claims em base64url>.<HMAC-SHA256 em base64url>`. */
function sign(claims: Record<string, unknown>, secret = SECRET): string {
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const mac = createHmac("sha256", secret).update(`v1.${payload}`).digest("base64url");
  return `v1.${payload}.${mac}`;
}

const claims = { userId: "u-1", runId: "run-1", projectId: "p-1", role: "organizador", exp: Math.floor(NOW / 1000) + 3600 };

describe("verifyRunToken", () => {
  test("accepts a token signed with the secret and returns what it says", () => {
    expect(verifyRunToken(sign(claims), SECRET, NOW)).toEqual(claims);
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
