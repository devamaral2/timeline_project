// @vitest-environment node
import { NextRequest, type NextResponse } from "next/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { deleteShareLink, getSession, postAccessKey, postInviteAccept, postInviteInspect, postLogin, postLogout, postRefresh, postShare, postShareLink } from "./session-routes";

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("AUTH_SERVICE_URL", "http://auth.test");
  fetchMock.mockImplementation(async () => new Response(JSON.stringify({ accessToken: "a", refreshToken: "r", accessTokenExpiresInSeconds: 900, userId: "u", name: "n" }), { status: 200 }));
});

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function request(method: string, cookies: string, address?: string) {
  return new NextRequest("http://web.test/api/session", {
    method,
    headers: {
      host: "web.test",
      origin: "http://web.test",
      "content-type": "application/json",
      cookie: cookies,
      ...(address ? { "cf-connecting-ip": address } : {}),
    },
    body: method === "GET" ? undefined : JSON.stringify({ email: "a@example.com", password: "x", token: "t" }),
  });
}

const signedIn = "braid_access=access-1; braid_refresh=refresh-1";

const calls: [string, (request: NextRequest) => Promise<NextResponse>, string, string][] = [
  ["login", postLogin, "POST", ""],
  ["renovacao", postRefresh, "POST", signedIn],
  ["saida", postLogout, "POST", signedIn],
  ["troca do link da agenda", postShare, "POST", ""],
  ["sessao do visitante", getSession, "GET", "braid_share=t"],
  ["abrir convite", postInviteInspect, "POST", ""],
  ["aceitar convite", postInviteAccept, "POST", ""],
  ["criar chave de acesso", postAccessKey, "POST", signedIn],
  ["criar o link da agenda", postShareLink, "POST", signedIn],
  ["revogar o link da agenda", deleteShareLink, "DELETE", signedIn],
];

/** Os headers da primeira chamada ao auth, que e a que ele registra ou limita. */
const sent = () => new Headers(fetchMock.mock.calls[0]?.[1]?.headers);

test.each(calls)("%s: o web repassa ao auth o endereco de quem o chamou", async (_label, route, method, cookies) => {
  await route(request(method, cookies, "203.0.113.7"));

  expect(sent().get("cf-connecting-ip")).toBe("203.0.113.7");
});

test.each(calls)("%s: sem o endereco no pedido, o web nao inventa um", async (_label, route, method, cookies) => {
  await route(request(method, cookies));

  expect(fetchMock).toHaveBeenCalled();
  expect(sent().has("cf-connecting-ip")).toBe(false);
});
