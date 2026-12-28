// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { postLocalModelsPairing } from "./session-routes";

const fetchMock = vi.fn<typeof fetch>();
const PAIRING = { code: "codigo-de-uso-unico", expiresAt: "2026-12-27T12:15:00.000Z" };

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("AUTH_SERVICE_URL", "http://auth.test");
  vi.stubEnv("MCP_PUBLIC_URL", "https://api.example.com/mcp");
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(PAIRING), { status: 201, headers: { "content-type": "application/json" } }));
});
afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const post = (cookie = "braid_access=access-1") => postLocalModelsPairing(new NextRequest("http://web.test/api/session/local-models-pairing", {
  method: "POST", headers: { origin: "http://web.test", host: "web.test", "content-type": "application/json", cookie }, body: "{}",
}));

test("o código vem do auth com a sessão da pessoa, com o endereço público do gateway, e não fica em cache", async () => {
  const response = await post();
  expect(response.status).toBe(201);
  expect(await response.json()).toEqual({ ...PAIRING, gateway: "https://api.example.com" });
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(fetchMock).toHaveBeenCalledWith("http://auth.test/auth/machine-pairings", expect.objectContaining({ method: "POST", headers: { authorization: "Bearer access-1" } }));
});

test("em desenvolvimento o endereço é o do auth da worktree; em produção sem o endereço não se gera código", async () => {
  vi.stubEnv("MCP_PUBLIC_URL", "");
  vi.stubEnv("AUTH_PORT", "3132");
  expect(await (await post()).json()).toMatchObject({ gateway: "http://localhost:3132" });
  fetchMock.mockClear();
  vi.stubEnv("NODE_ENV", "production");
  expect((await post()).status).toBe(503);
  expect(fetchMock).not.toHaveBeenCalled();
});

test("sem sessão não há código", async () => {
  expect((await post("")).status).toBe(401);
  expect(fetchMock).not.toHaveBeenCalled();
});
