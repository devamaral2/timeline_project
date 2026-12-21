import { createHmac } from "node:crypto";
import { describe, expect, test } from "vitest";
import { signRunToken, verifyRunToken } from "./run-token";
import { deriveScreenRootSecret, deriveUserScreenSecret, signScreenToken, verifyScreenToken } from "./screen-token";
import { deriveUserBoxSecret } from "./user-box";

const MASTER = "m".repeat(40);
const ROOT = deriveScreenRootSecret(MASTER);
const NOW = Date.UTC(2026, 11, 21, 12);

describe("a credencial da tela (ADR 0065)", () => {
  test("a raiz da tela sai do segredo mestre, e nenhum segredo de tela e o de um box", () => {
    expect(ROOT).toMatch(/^[0-9a-f]{64}$/);
    expect(ROOT).not.toContain(MASTER);
    expect(deriveUserScreenSecret(ROOT, "user-a")).not.toBe(deriveUserScreenSecret(ROOT, "user-b"));
    expect(deriveUserScreenSecret(ROOT, "user-a")).not.toBe(deriveUserBoxSecret(MASTER, "user-a"));
  });

  test("a raiz e o HMAC que o carregador do 1Password calcula para o container da API (scripts/onepassword/loader.mjs)", () => {
    expect(ROOT).toBe(createHmac("sha256", MASTER).update("braid-screen-root:v1").digest("hex"));
  });

  test("o token vale so para o segredo de tela daquela pessoa, ate vencer", () => {
    const secret = deriveUserScreenSecret(ROOT, "user-a");
    const token = signScreenToken({ secret, userId: "user-a", now: NOW });
    expect(verifyScreenToken(token, secret, NOW)).toMatchObject({ userId: "user-a" });
    expect(verifyScreenToken(token, deriveUserScreenSecret(ROOT, "user-b"), NOW)).toBeUndefined();
    expect(verifyScreenToken(token, secret, NOW + 61_000)).toBeUndefined();
    expect(verifyScreenToken(`${token}x`, secret, NOW)).toBeUndefined();
    expect(verifyScreenToken(token, undefined, NOW)).toBeUndefined();
  });

  test("o token de uma execucao nao abre a tela, e o da tela nao chama ferramenta, nem com o mesmo segredo", () => {
    const secret = deriveUserBoxSecret(MASTER, "user-a");
    const run = signRunToken({ secret, userId: "user-a", runId: "r-1", role: "coder", now: NOW });
    const screen = signScreenToken({ secret, userId: "user-a", now: NOW });
    expect(verifyScreenToken(run, secret, NOW)).toBeUndefined();
    expect(verifyRunToken(screen, secret, NOW)).toBeUndefined();
  });

  test("recusa segredo mestre curto e usuario vazio", () => {
    expect(() => deriveScreenRootSecret("curto")).toThrow(/32/);
    expect(() => deriveUserScreenSecret(ROOT, " ")).toThrow();
  });
});
