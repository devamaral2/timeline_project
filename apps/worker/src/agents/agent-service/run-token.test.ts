import { createHmac } from "node:crypto";
import { describe, expect, test } from "vitest";
import { RUN_TOKEN_TTL_MS, signRunToken } from "./run-token";

const SECRET = "s".repeat(40);
const NOW = Date.UTC(2026, 11, 17, 12, 0, 0);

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

    const claims = JSON.parse(Buffer.from(token.split(".")[1] as string, "base64url").toString("utf8")) as Record<string, unknown>;
    expect(claims).not.toHaveProperty("projectId");
  });

  test("a validade e a duracao maxima da execucao, e outro segredo da outra assinatura", () => {
    const a = signRunToken({ secret: SECRET, userId: "u", runId: "r", role: "researcher", now: NOW, ttlMs: 60_000 });
    const b = signRunToken({ secret: "x".repeat(40), userId: "u", runId: "r", role: "researcher", now: NOW, ttlMs: 60_000 });

    expect(JSON.parse(Buffer.from(a.split(".")[1] as string, "base64url").toString("utf8"))).toMatchObject({ exp: Math.floor(NOW / 1000) + 60 });
    expect(a.split(".")[2]).not.toBe(b.split(".")[2]);
  });
});
