// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import nextConfig from "../../../next.config";
import { postInviteAccept, postInviteInspect } from "./session-routes";

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("AUTH_SERVICE_URL", "http://auth.test");
});

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function request(path: string, body: unknown) {
  return new NextRequest(`http://web.test${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://web.test", host: "web.test" },
    body: JSON.stringify(body),
  });
}

const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("nada do web repassa /auth/* direto ao auth: passaria por fora da guarda das rotas de sessao", async () => {
  const rewrites = await nextConfig.rewrites!();
  expect((rewrites as { source: string }[]).map((rewrite) => rewrite.source)).toEqual(["/api/:path*"]);
});

test("abrir um convite leva o token ao auth e devolve o que ele disse", async () => {
  const invite = { name: "Amara", email: "a***@example.com", expiresAt: "2026-09-06T12:00:00.000Z" };
  fetchMock.mockResolvedValueOnce(json(invite, 201));

  const response = await postInviteInspect(request("/api/session/invite/inspect", { token: "t" }));

  expect(response.status).toBe(201);
  expect(await response.json()).toEqual(invite);
  expect(fetchMock).toHaveBeenCalledWith("http://auth.test/auth/invites/inspect", expect.objectContaining({ method: "POST", body: JSON.stringify({ token: "t" }) }));
});

test("uma senha recusada chega a tela com o motivo", async () => {
  fetchMock.mockResolvedValueOnce(json({ code: "password_compromised" }, 422));

  const response = await postInviteAccept(request("/api/session/invite/accept", { token: "t", password: "x" }));

  expect(response.status).toBe(422);
  expect(await response.json()).toEqual({ code: "password_compromised" });
});

test("o limite do auth chega a tela com o tempo de espera", async () => {
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 429, headers: { "retry-after": "60" } }));

  const response = await postInviteAccept(request("/api/session/invite/accept", { token: "t", password: "x" }));

  expect(response.status).toBe(429);
  expect(response.headers.get("retry-after")).toBe("60");
});
