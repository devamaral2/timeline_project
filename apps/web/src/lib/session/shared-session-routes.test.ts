// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { proxy } from "@/proxy";
import { getSession, postLogin, postShare } from "./session-routes";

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

function request(path: string, init: { body?: unknown; cookies?: Record<string, string>; headers?: Record<string, string> } = {}) {
  const headers = new Headers({ "content-type": "application/json", origin: "http://web.test", host: "web.test", ...init.headers });
  if (init.cookies) {
    headers.set("cookie", Object.entries(init.cookies).map(([name, value]) => `${name}=${value}`).join("; "));
  }
  return new NextRequest(`http://web.test${path}`, {
    method: init.body === undefined ? "GET" : "POST",
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const OWNER = { userId: "owner-1", name: "Ana" };

test("trocar o segredo do link devolve o dono como somente leitura e guarda o segredo em cookie httpOnly", async () => {
  fetchMock.mockResolvedValueOnce(json(OWNER));

  const response = await postShare(request("/api/session/share", { body: { token: "segredo" } }));

  expect(await response.json()).toEqual({ ...OWNER, email: null, readOnly: true });
  expect(response.cookies.get("braid_share")).toMatchObject({ value: "segredo", httpOnly: true, path: "/" });
});

test.each(["braid_access", "braid_refresh"])("quem tem o cookie %s continua na própria conta", async (cookie) => {
  const response = await postShare(request("/api/session/share", { body: { token: "segredo" }, cookies: { [cookie]: "x" } }));

  expect(response.status).toBe(409);
  expect(response.cookies.get("braid_share")).toBeUndefined();
  expect(fetchMock).not.toHaveBeenCalled();
});

test("um envio que não é JSON não planta o cookie", async () => {
  const response = await postShare(
    request("/api/session/share", { body: { token: "segredo" }, headers: { "content-type": "text/plain" } }),
  );

  expect(response.status).toBe(400);
  expect(fetchMock).not.toHaveBeenCalled();
});

test("a sessão do visitante vem do link; um link que deixou de valer apaga o cookie", async () => {
  fetchMock.mockResolvedValueOnce(json(OWNER));
  const valid = await getSession(request("/api/session", { cookies: { braid_share: "segredo" } }));
  expect(await valid.json()).toEqual({ ...OWNER, email: null, readOnly: true });

  fetchMock.mockResolvedValueOnce(json({}, 401));
  const revoked = await getSession(request("/api/session", { cookies: { braid_share: "segredo" } }));
  expect(revoked.status).toBe(401);
  expect(revoked.cookies.get("braid_share")).toMatchObject({ value: "", maxAge: 0 });
});

test("o limite de tentativas do link chega ao navegador com o tempo de espera, na troca do segredo e na sessão", async () => {
  const limited = () => new Response("{}", { status: 429, headers: { "retry-after": "120" } });

  fetchMock.mockResolvedValueOnce(limited());
  const exchange = await postShare(request("/api/session/share", { body: { token: "segredo" } }));
  fetchMock.mockResolvedValueOnce(limited());
  const session = await getSession(request("/api/session", { cookies: { braid_share: "segredo" } }));

  for (const response of [exchange, session]) {
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("120");
  }
  // Barrado não é revogado: o cookie continua para depois da espera.
  expect(session.cookies.get("braid_share")).toBeUndefined();
});

test("com um refresh guardado, o link não substitui a conta: responde 401 para o cliente renovar", async () => {
  const response = await getSession(request("/api/session", { cookies: { braid_share: "segredo", braid_refresh: "r" } }));

  expect(response.status).toBe(401);
  expect(fetchMock).not.toHaveBeenCalled();
});

test("entrar na conta apaga o cookie do visitante", async () => {
  fetchMock
    .mockResolvedValueOnce(json({ accessToken: "a", refreshToken: "r", accessTokenExpiresInSeconds: 900 }))
    .mockResolvedValueOnce(json({ userId: "user-1", name: "Bia", email: "bia@example.com" }));

  const response = await postLogin(request("/api/session/login", { body: { email: "bia@example.com", password: "x" } }));

  expect(response.cookies.get("braid_share")).toMatchObject({ value: "", maxAge: 0 });
});

test("o proxy manda o segredo do cookie só sem access token, e descarta o que o navegador mandar", () => {
  const sent = (cookie: string, headers: Record<string, string> = {}) =>
    proxy(new NextRequest("http://web.test/api/tasks", { headers: { cookie, ...headers } }))
      .headers.get("x-middleware-request-x-share-token");

  expect(sent("braid_share=segredo")).toBe("segredo");
  expect(sent("braid_share=segredo; braid_access=access-1")).toBeNull();
  expect(sent("", { "x-share-token": "forjado" })).toBeNull();
});
