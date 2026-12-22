import { generateKeyPairSync, sign } from "node:crypto";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiClient } from "./api-client";
import { readConfig } from "./config";
import { createMcpHttpServer } from "./server";
import { badgedFetch, type BadgeSigning, mcpBadge } from "./testing/badges";

/**
 * O MCP servindo uma execucao com o token por execucao do auth (ADR 0061): ele confere o token com a chave publica do auth, so
 * aceita a chave de idempotencia daquela execucao e chama a API de volta pelo auth, com o mesmo token.
 */

const NOW = Date.UTC(2026, 11, 21, 12, 0, 0);
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "chave-1" };
const signing: BadgeSigning = { privateKey, kid: "chave-1" };

function runToken(claims: Record<string, unknown> = {}): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = part({ alg: "EdDSA", typ: "run+jwt", kid: "chave-1" });
  const iat = NOW / 1000;
  const payload = part({ sub: "u-7", run: "run-9", role: "organizador", prj: "p-casa", aud: "app-mcp", iat, exp: iat + 600, jti: "j-1", ...claims });
  return `${header}.${payload}.${sign(null, Buffer.from(`${header}.${payload}`), privateKey).toString("base64url")}`;
}

describe("o MCP com o token por execucao do auth", () => {
  let jwks: Server;
  let server: Server;
  let url: string;
  let now = NOW;
  const jwksRequests: string[] = [];
  const fetchApi = vi.fn<typeof fetch>();

  beforeAll(async () => {
    jwks = createServer((request, response) => {
      jwksRequests.push(request.url ?? "");
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ keys: [jwk] }));
    });
    jwks.listen(0, "127.0.0.1");
    await once(jwks, "listening");
    const config = readConfig({ AUTH_SERVICE_URL: `http://127.0.0.1:${(jwks.address() as AddressInfo).port}` });
    server = createMcpHttpServer(config, new ApiClient(config, fetchApi), { now: () => now });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
  });
  beforeEach(() => {
    now = NOW;
    fetchApi.mockReset();
  });
  afterAll(async () => {
    for (const open of [server, jwks]) await new Promise((resolve) => open.close(resolve));
  });

  const badged = badgedFetch({ signing, now: () => now });
  const post = (token: string, body: unknown, headers: Record<string, string> = {}) =>
    badged(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
      body: JSON.stringify(body),
    });
  const toolCall = (name: string, args: unknown) => ({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  const LIST = { jsonrpc: "2.0", id: 1, method: "tools/list" };

  it("chama a API pelo auth com o mesmo token, sem identidade nem execucao proprias, no projeto da execucao", async () => {
    fetchApi.mockImplementation(async () => Response.json({ taskId: "t-1" }, { status: 201 }));
    const token = runToken();
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(url), {
        fetch: badged,
        requestInit: { headers: { authorization: `Bearer ${token}`, "idempotency-key": "run-9:c1", "x-auth-user-id": "outra" } },
      }),
    );

    const { tools } = await client.listTools();
    await client.callTool({ name: "create_task", arguments: { name: "Pintar" } });
    await client.close();

    // A execucao nao escreve a chave de idempotencia: ela vem do cabecalho.
    const createTask = tools.find((tool) => tool.name === "create_task");
    expect(Object.keys(createTask?.inputSchema.properties ?? {})).not.toContain("idempotencyKey");
    const [target, init] = fetchApi.mock.calls[0] as [string, RequestInit];
    expect(target).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/api\/tasks$/);
    expect(init.headers).toEqual({
      authorization: `Bearer ${token}`,
      "x-braid-via": "mcp",
      accept: "application/json",
      "content-type": "application/json",
      "idempotency-key": "run-9:c1",
    });
    expect(JSON.parse(String(init.body))).toEqual({ name: "Pintar", projectId: "p-casa" });
    expect(jwksRequests).toContain("/.well-known/jwks.json");
  });

  it.each([
    ["com destino ao computador", () => runToken({ aud: "computer" })],
    ["vencido", () => runToken({ exp: NOW / 1000 - 1, iat: NOW / 1000 - 601 })],
    ["com a pessoa trocada depois de assinado", () => {
      const [header, , signature] = runToken().split(".");
      return `${header}.${runToken({ sub: "u-8" }).split(".")[1]}.${signature}`;
    }],
  ])("recusa com 401 o token %s", async (_, make) => {
    expect((await post(make(), LIST)).status).toBe(401);
    expect(fetchApi).not.toHaveBeenCalled();
  });

  describe("o cracha do auth em cada pedido (ADR 0070)", () => {
    const sign = (options: Parameters<typeof mcpBadge>[1] = {}, bearer = runToken()) => mcpBadge(bearer, { signing, now: NOW, ...options });
    const rawPost = (headers: Record<string, string>, token = runToken()) =>
      fetch(url, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
        body: JSON.stringify(LIST),
      });

    it("aceita o cracha certo, assinado para este metodo e este caminho", async () => {
      expect((await rawPost(sign())).status).toBe(200);
    });

    it.each([
      ["sem cracha, so o token e os cabecalhos de identidade", () => ({ "x-auth-user-id": "u-7", "x-auth-credential": "run-token" })],
      ["de outra audiencia (a da API)", () => sign({ audience: "api" })],
      ["de outro caminho", () => sign({ path: "/api/tasks" })],
      ["de outro metodo", () => sign({ method: "GET" })],
      ["vencido", () => sign({ now: NOW - 3_600_000 })],
      ["de uma pessoa que nao e a do token", () => mcpBadge(runToken({ sub: "u-8" }), { signing, now: NOW })],
      ["de outra execucao", () => mcpBadge(runToken({ run: "run-10" }), { signing, now: NOW })],
      ["de chave de acesso, com o token por execucao no Bearer", () => mcpBadge(`bak_${"a".repeat(43)}`, { signing, now: NOW })],
      ["assinado por uma chave que o auth nao publica", () => sign({ signing: { privateKey: generateKeyPairSync("ed25519").privateKey, kid: "chave-1" } })],
      ["com o corpo trocado depois de assinado", () => {
        const [header, , signature] = sign()["x-auth-badge"]?.split(".") ?? [];
        return { "x-auth-badge": `${header}.${sign({}, runToken({ sub: "u-8" }))["x-auth-badge"]?.split(".")[1]}.${signature}` };
      }],
    ])("recusa com 401 o pedido %s", async (_, headers) => {
      expect((await rawPost(headers())).status).toBe(401);
      expect(fetchApi).not.toHaveBeenCalled();
    });

    it("o /health segue aberto, sem cracha", async () => {
      expect((await fetch(url.replace("/mcp", "/health"))).status).toBe(200);
    });
  });

  it("o mesmo token deixa de entrar quando vence", async () => {
    const token = runToken();
    expect((await post(token, LIST)).status).toBe(200);

    now = NOW + 601_000;

    expect((await post(token, LIST)).status).toBe(401);
  });

  it.each([
    ["sem chave", undefined],
    ["com a chave de outra execucao", "run-1:c1"],
    ["com a chave de uma execucao que so comeca igual", "run-90:c1"],
  ])("recusa a chamada de ferramenta %s, sem chegar a API", async (_, key) => {
    const response = await post(runToken(), toolCall("create_task", { name: "x" }), key ? { "idempotency-key": key } : {});

    expect(response.status).toBe(400);
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("o erro que volta ao modelo nunca leva o token", async () => {
    const token = runToken();
    fetchApi.mockImplementation(async () => Response.json({ error: `recusado Bearer ${token}` }, { status: 403 }));

    const response = await post(token, toolCall("list_projects", {}), { "idempotency-key": "run-9:c1" });
    const body = await response.text();

    expect(body).toContain("API 403");
    expect(body).not.toContain(token);
  });
});
