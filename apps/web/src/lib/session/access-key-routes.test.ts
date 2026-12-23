// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { deleteAccessKey, getAccessKeys, postAccessKey } from "./session-routes";

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("AUTH_SERVICE_URL", "http://auth.test");
  vi.stubEnv("MCP_PUBLIC_URL", "https://api.example.com/mcp");
});

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const PATH = "/api/session/access-keys";
const signedIn = { braid_access: "access-1" };

function request(method: string, path: string, init: { body?: string; type?: string; cookies?: Record<string, string> } = {}) {
  // Toda mudança leva corpo JSON; a leitura não leva nada.
  const body = init.body ?? (method === "GET" ? undefined : "{}");
  const headers = new Headers({ origin: "http://web.test", host: "web.test" });
  if (body !== undefined) headers.set("content-type", init.type ?? "application/json");
  const cookies = init.cookies ?? signedIn;
  headers.set("cookie", Object.entries(cookies).map(([name, value]) => `${name}=${value}`).join("; "));
  return new NextRequest(`http://web.test${path}`, { method, headers, body });
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const KEY = { id: "key-1", name: "notebook", lastFour: "wxyz", createdAt: "2026-12-21T10:00:00.000Z", expiresAt: null, lastUsedAt: null };

test("a lista vem do auth com a sessão, junto do endereço do MCP desta instalação", async () => {
  fetchMock.mockResolvedValueOnce(json({ keys: [KEY] }));

  const response = await getAccessKeys(request("GET", PATH));

  expect(await response.json()).toEqual({ keys: [KEY], mcpUrl: "https://api.example.com/mcp" });
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(fetchMock).toHaveBeenCalledWith("http://auth.test/auth/access-keys", expect.objectContaining({ method: "GET", headers: { authorization: "Bearer access-1" } }));
});

test("em desenvolvimento, sem MCP_PUBLIC_URL, o endereço é o do auth da worktree; em produção não há chute", async () => {
  vi.stubEnv("MCP_PUBLIC_URL", "");
  vi.stubEnv("AUTH_PORT", "3132");
  fetchMock.mockImplementation(async () => json({ keys: [] }));

  expect(await (await getAccessKeys(request("GET", PATH))).json()).toMatchObject({ mcpUrl: "http://localhost:3132/mcp" });
  vi.stubEnv("NODE_ENV", "production");
  expect(await (await getAccessKeys(request("GET", PATH))).json()).toMatchObject({ mcpUrl: null });
});

test("a criação repassa nome e validade e devolve a chave inteira sem deixar guardar em cache", async () => {
  fetchMock.mockResolvedValueOnce(json({ ...KEY, key: "bak_secreta" }, 201));
  const body = JSON.stringify({ name: "notebook", expiresAt: "2027-01-20T10:00:00.000Z" });

  const response = await postAccessKey(request("POST", PATH, { body }));

  expect(response.status).toBe(201);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({ ...KEY, key: "bak_secreta" });
  expect(fetchMock).toHaveBeenCalledWith(
    "http://auth.test/auth/access-keys",
    expect.objectContaining({ method: "POST", headers: { authorization: "Bearer access-1", "content-type": "application/json" }, body }),
  );
});

test("o limite de criação chega ao navegador com o tempo de espera", async () => {
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 429, headers: { "retry-after": "1800" } }));

  const response = await postAccessKey(request("POST", PATH, { body: JSON.stringify({ name: "notebook" }) }));

  expect(response.status).toBe(429);
  expect(response.headers.get("retry-after")).toBe("1800");
});

test("um formulário de outro site não cria chave", async () => {
  const response = await postAccessKey(request("POST", PATH, { body: "name=x", type: "application/x-www-form-urlencoded" }));

  expect(response.status).toBe(400);
  expect(fetchMock).not.toHaveBeenCalled();
});

test("revoga pelo id, e um id que sairia do caminho nem chega ao auth", async () => {
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));

  expect((await deleteAccessKey(request("DELETE", `${PATH}?id=key-1`))).status).toBe(204);
  expect(fetchMock).toHaveBeenCalledWith("http://auth.test/auth/access-keys/key-1", expect.objectContaining({ method: "DELETE" }));

  fetchMock.mockClear();
  for (const id of ["", "..", "a/b", "%2e%2e"]) {
    expect((await deleteAccessKey(request("DELETE", `${PATH}?id=${encodeURIComponent(id)}`))).status).toBe(400);
  }
  expect(fetchMock).not.toHaveBeenCalled();
});

test("visitante do link da agenda não alcança nenhuma das três", async () => {
  const cookies = { braid_share: "segredo-do-link" };

  expect((await getAccessKeys(request("GET", PATH, { cookies }))).status).toBe(401);
  expect((await postAccessKey(request("POST", PATH, { body: "{}", cookies }))).status).toBe(401);
  expect((await deleteAccessKey(request("DELETE", `${PATH}?id=key-1`, { cookies }))).status).toBe(401);
  expect(fetchMock).not.toHaveBeenCalled();
});
