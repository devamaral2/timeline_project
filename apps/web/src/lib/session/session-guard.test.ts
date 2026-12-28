// @vitest-environment node
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROUTES = join(HERE, "../../app/api/session");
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

type Handler = (request: NextRequest) => Promise<Response>;

/** Toda rota de `/api/session/*` que muda algo, lida da pasta: uma rota nova entra aqui sem ninguem lembrar dela. */
async function mutations(): Promise<{ name: string; method: string; path: string; handler: Handler }[]> {
  const files = readdirSync(ROUTES, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith("route.ts"));
  const found = await Promise.all(
    files.map(async (file) => {
      const module = (await import(/* @vite-ignore */ join(ROUTES, file))) as Record<string, Handler>;
      const path = `/api/session/${file.replace(/\/?route\.ts$/, "")}`;
      return Object.entries(module)
        .filter(([method]) => method !== "GET")
        .map(([method, handler]) => ({ name: `${method} ${path}`, method, path, handler }));
    }),
  );
  return found.flat();
}

const ROUTE_LIST = await mutations();

function request(method: string, path: string, init: { origin?: string | null; type?: string | null; body?: string | null; host?: string } = {}) {
  const { origin = "https://web.example.test", type = "application/json", body = "{}", host = "web.example.test" } = init;
  const headers = new Headers({
    host,
    cookie: "braid_access=access-1; braid_refresh=refresh-1",
    ...(origin === null ? {} : { origin }),
    ...(type === null ? {} : { "content-type": type }),
  });
  // O web atras do proxy ve HTTP e o nome publico no Host; a URL interna nao conta.
  return new NextRequest(`http://0.0.0.0:3000${path}?id=key-1`, { method, headers, body: body ?? undefined });
}

test("as rotas que mudam a sessao estao todas aqui", () => {
  expect(ROUTE_LIST.map((route) => route.name).sort()).toEqual(
    expect.arrayContaining([
      "DELETE /api/session/access-keys",
      "DELETE /api/session/share",
      "DELETE /api/session/share-link",
      "POST /api/session/access-keys",
      "POST /api/session/invite/accept",
      "POST /api/session/invite/inspect",
      "POST /api/session/local-models-pairing",
      "POST /api/session/login",
      "POST /api/session/logout",
      "POST /api/session/refresh",
      "POST /api/session/share",
      "POST /api/session/share-link",
    ]),
  );
});

describe.each(ROUTE_LIST)("$name", ({ method, path, handler }) => {
  async function refused(init: Parameters<typeof request>[2], status: number) {
    const response = await handler(request(method, path, init));
    expect(response.status).toBe(status);
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  }

  test.each([
    ["de outro site", "https://atacante.example"],
    ["de um irmao do mesmo dominio", "https://outro.example.test"],
    ["de outra porta", "https://web.example.test:8443"],
    ["opaca", "null"],
    ["de outra extensao", "chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"],
    ["ausente", null],
  ])("recusa origem %s", async (_label, origin) => {
    await refused({ origin }, 403);
  });

  test.each([
    ["sem content-type", { type: null }],
    ["de formulario", { type: "application/x-www-form-urlencoded", body: "a=1" }],
    ["de texto", { type: "text/plain" }],
    ["de tipo parecido", { type: "application/jsonx" }],
    ["vazio", { body: null }],
    ["que nao e JSON", { body: "{" }],
  ])("recusa corpo %s", async (_label, init) => {
    await refused(init, 400);
  });
});

/** O id que o Chrome da a extensao: os 128 primeiros bits do SHA-256 da chave publica do manifesto, em letras de a a p. */
function extensionOrigin(): string {
  const manifest = JSON.parse(readFileSync(join(HERE, "../../../../extension/manifest.json"), "utf8")) as { key: string };
  const digest = createHash("sha256").update(Buffer.from(manifest.key, "base64")).digest("hex").slice(0, 32);
  return `chrome-extension://${[...digest].map((hex) => String.fromCharCode("a".charCodeAt(0) + Number.parseInt(hex, 16))).join("")}`;
}

test("a extensao do repo renova a sessao pela origem dela, e so isso", async () => {
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ accessToken: "a-2", refreshToken: "r-2", accessTokenExpiresInSeconds: 900 }), { status: 200 }));
  const origin = extensionOrigin();
  const route = (name: string) => ROUTE_LIST.find((candidate) => candidate.name === name)!.handler;

  const refreshed = await route("POST /api/session/refresh")(request("POST", "/api/session/refresh", { origin }));
  expect(refreshed.status).toBe(204);

  fetchMock.mockClear();
  for (const { name, method, path, handler } of ROUTE_LIST.filter((candidate) => candidate.name !== "POST /api/session/refresh")) {
    expect((await handler(request(method, path, { origin }))).status, name).toBe(403);
  }
  expect(fetchMock).not.toHaveBeenCalled();
});

test.each([
  ["com charset", { type: "application/json; charset=utf-8" }],
  ["em localhost com porta", { origin: "http://localhost:3010", host: "localhost:3010" }],
  ["com a porta padrao escrita no Host", { origin: "https://web.example.test", host: "web.example.test:443" }],
])("aceita o pedido do proprio app %s", async (_label, init) => {
  const logout = ROUTE_LIST.find((route) => route.name === "POST /api/session/logout")!;
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
  expect((await logout.handler(request("POST", logout.path, init))).status).toBe(204);
});
