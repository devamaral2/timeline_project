import { type AuthPublicKeys, BADGE_TTL_SECONDS, verifyAuthBadge } from "@repo/runtime/auth-badge";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestApp, type TestApp } from "../../testing/create-test-app";
import { IssueBadgeUseCase } from "./issue-badge.usecase";

/**
 * O cracha que o auth assina em cada pedido repassado (ADR 0070): assinado com a chave ativa que o JWKS publica, amarrado a
 * pessoa, a credencial, ao metodo, ao caminho e a audiencia, curto, e sem uma transacao de escrita por pedido.
 */
describe("o cracha que o auth assina", () => {
  let app: TestApp;
  let now = new Date("2026-12-22T12:00:00Z");
  let keys: AuthPublicKeys;

  beforeEach(async () => {
    now = new Date("2026-12-22T12:00:00Z");
    app = await createTestApp({}, { ensureSigningKey: true, clock: { now: () => now } });
    keys = { publicKeyFor: (kid) => app.core.signingKeyService.publicKeyFor(kid) };
  });
  afterEach(() => app.close());

  const request = { audience: "api", method: "POST", path: "/api/tasks?x=1" } as const;
  const verify = (token: string, over: Partial<Parameters<typeof verifyAuthBadge>[1]> = {}) =>
    verifyAuthBadge(token, { keys, audience: "api", method: "POST", path: "/api/tasks?x=1", now: now.getTime(), ...over });

  it("diz a pessoa, a credencial, o papel e o pedido, e a chave publica do JWKS o confere", async () => {
    const token = await app.core.issueBadge.sign(request, { userId: "u-1", credential: "session", sessionId: "s-1", admin: true });

    expect(await verify(token)).toEqual({ userId: "u-1", credential: "session", sessionId: "s-1", admin: true, permission: undefined, runId: undefined });
  });

  it("leva a permissao da chave de dispositivo e a execucao do token por execucao", async () => {
    const device = await app.core.issueBadge.sign(request, { userId: "u-1", credential: "device-key", permission: "transcription:work" });
    const run = await app.core.issueBadge.sign({ ...request, audience: "mcp", path: "/mcp" }, { userId: "u-1", credential: "run-token", runId: "run-9" });

    expect(await verify(device)).toMatchObject({ credential: "device-key", permission: "transcription:work", admin: false });
    expect(await verify(run, { audience: "mcp", path: "/mcp" })).toMatchObject({ credential: "run-token", runId: "run-9" });
  });

  it("so vale para o metodo, o caminho e a audiencia para os quais foi assinado, e por pouco tempo", async () => {
    const token = await app.core.issueBadge.sign(request, { userId: "u-1", credential: "session" });

    expect(await verify(token, { method: "GET" })).toBeUndefined();
    expect(await verify(token, { path: "/api/tasks" })).toBeUndefined();
    expect(await verify(token, { audience: "mcp" })).toBeUndefined();
    expect(await verify(token, { now: now.getTime() + (BADGE_TTL_SECONDS - 1) * 1000 })).toBeDefined();
    expect(await verify(token, { now: now.getTime() + (BADGE_TTL_SECONDS + 1) * 1000 })).toBeUndefined();
  });

  it("guarda a chave ativa por um minuto: nao abre uma transacao de escrita por pedido", async () => {
    const transaction = vi.spyOn(app.core.database, "transaction");

    for (let index = 0; index < 20; index += 1) await app.core.issueBadge.sign(request, { userId: "u-1", credential: "session" });
    expect(transaction).toHaveBeenCalledTimes(1);

    now = new Date(now.getTime() + 61_000);
    const later = await app.core.issueBadge.sign(request, { userId: "u-1", credential: "session" });

    expect(transaction).toHaveBeenCalledTimes(2);
    expect(await verify(later, { now: now.getTime() })).toBeDefined();
  });

  it("pedidos juntos na primeira vez dividem a mesma leitura da chave", async () => {
    const transaction = vi.spyOn(app.core.database, "transaction");

    await Promise.all(Array.from({ length: 10 }, () => app.core.issueBadge.sign(request, { userId: "u-1", credential: "session" })));

    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it("sem chave ativa nao assina nada", async () => {
    const empty = new IssueBadgeUseCase(
      app.core.database,
      { signBadge: () => "x", publicKeyFor: async () => null },
      { now: () => now },
    );
    // Uma transacao que nao acha chave ativa (a leitura da chave falha): o erro sobe, nunca um cracha sem assinatura.
    vi.spyOn(app.core.database, "transaction").mockRejectedValue(new Error("sem chave ativa"));

    await expect(empty.sign(request, { userId: "u-1", credential: "session" })).rejects.toThrow("sem chave ativa");
  });
});
