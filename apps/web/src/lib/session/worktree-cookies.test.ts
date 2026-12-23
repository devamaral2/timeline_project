// @vitest-environment node
import { NextRequest, type NextResponse } from "next/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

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

/** O web de uma worktree: os nomes dos cookies saem do ambiente quando os módulos carregam. */
async function web(slug: string, nodeEnv = "development") {
  vi.stubEnv("NODE_ENV", nodeEnv);
  vi.stubEnv("WORKTREE_SLUG", slug);
  vi.resetModules();
  return { ...(await import("./session-routes")), ...(await import("../../proxy")) };
}

type Web = Awaited<ReturnType<typeof web>>;

/** O que o navegador guarda para `localhost`: um jar só, porque cookie não separa por porta. */
type Jar = Map<string, string>;

function store(jar: Jar, response: NextResponse): void {
  for (const { name, value } of response.cookies.getAll()) {
    if (value) jar.set(name, value);
    else jar.delete(name);
  }
}

function request(path: string, jar: Jar, body: unknown = {}) {
  const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
  return new NextRequest(`http://localhost${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost", host: "localhost", cookie },
    body: JSON.stringify(body),
  });
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

async function login(app: Web, jar: Jar, tokens: string): Promise<void> {
  fetchMock
    .mockResolvedValueOnce(
      json({ accessToken: `access-${tokens}`, refreshToken: `refresh-${tokens}`, accessTokenExpiresInSeconds: 900 }),
    )
    .mockResolvedValueOnce(json({ userId: "user-1", name: "Ana", email: "ana@example.com" }));
  store(jar, await app.postLogin(request("/api/session/login", jar, { email: "ana@example.com", password: "secret" })));
}

function bearer(app: Web, jar: Jar): string | null {
  return app.proxy(request("/api/tasks", jar)).headers.get("x-middleware-request-authorization");
}

test("o login numa worktree não troca nem encerra a sessão de outra no mesmo navegador", async () => {
  const jar: Jar = new Map();
  await login(await web("worktree-a"), jar, "a");
  await login(await web("worktree-b"), jar, "b");

  const a = await web("worktree-a");
  expect(bearer(a, jar)).toBe("Bearer access-a");

  // A renovação de A é recusada: o navegador sai de A e continua em B.
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 401 }));
  store(jar, await a.postRefresh(request("/api/session/refresh", jar)));

  expect(JSON.parse(String(fetchMock.mock.lastCall?.[1]?.body))).toEqual({ refreshToken: "refresh-a" });
  expect(bearer(a, jar)).toBeNull();
  expect(bearer(await web("worktree-b"), jar)).toBe("Bearer access-b");
});

test("em produção os nomes dos cookies não levam o slug", async () => {
  const jar: Jar = new Map();
  await login(await web("worktree-a", "production"), jar, "a");

  expect([...jar.keys()].sort()).toEqual(["braid_access", "braid_refresh"]);
});
