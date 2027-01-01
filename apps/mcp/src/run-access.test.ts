import { createHmac, generateKeyPairSync, sign } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { once } from "node:events";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { RUN_DELETE_ALLOWED, RUN_DELETE_HEADER } from "@repo/contracts/access-key";
import { ApiClient } from "./api-client";
import { type McpConfig, readConfig } from "./config";
import { createMcpHttpServer } from "./server";
import { badgedFetch, type BadgeSigning } from "./testing/badges";

const NOW = Date.UTC(2026, 11, 21, 12, 0, 0);
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1" };
const badged = badgedFetch({ signing: { privateKey, kid: "k1" } satisfies BadgeSigning, now: () => NOW });

function runToken(claims: Record<string, unknown> = {}): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = part({ alg: "EdDSA", typ: "run+jwt", kid: "k1" });
  const iat = NOW / 1000;
  const payload = part({ sub: "u-7", run: "run-9", role: "organizador", prj: "p-casa", aud: "app-mcp", iat, exp: iat + 600, jti: "j-1", ...claims });
  return `${header}.${payload}.${sign(null, Buffer.from(`${header}.${payload}`), privateKey).toString("base64url")}`;
}

/** O token HMAC antigo (do worker) e o `MCP_TOKEN` antigo: os dois sao recusados agora. */
function legacyHmacToken(): string {
  const payload = Buffer.from(JSON.stringify({ userId: "u-7", runId: "run-9", projectId: "p-casa", role: "organizador", exp: Math.floor(NOW / 1000) + 3600 })).toString("base64url");
  return `v1.${payload}.${createHmac("sha256", "r".repeat(40)).update(`v1.${payload}`).digest("base64url")}`;
}

/** O token por execucao do auth de destino `computer`: assinatura boa, destino errado. */
function computerToken(): string {
  return runToken({ aud: "computer", role: "coder" });
}

describe("the MCP serving an agent run (ADR 0061)", () => {
  let jwks: Server;
  let server: Server;
  let baseUrl: string;
  let authUrl: string;
  let config: McpConfig;
  const fetchApi = vi.fn<typeof fetch>();

  beforeAll(async () => {
    jwks = createServer((_request, response) => {
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ keys: [jwk] }));
    });
    jwks.listen(0, "127.0.0.1");
    await once(jwks, "listening");
    authUrl = `http://127.0.0.1:${(jwks.address() as AddressInfo).port}`;
    config = readConfig({ AUTH_SERVICE_URL: authUrl });
    server = createMcpHttpServer(config, new ApiClient(config, fetchApi), { now: () => NOW });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    await new Promise((resolve) => jwks.close(resolve));
  });
  beforeEach(() => fetchApi.mockReset());

  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

  async function connect(token = runToken(), headers: Record<string, string> = {}): Promise<Client> {
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), { fetch: badged, requestInit: { headers: { authorization: `Bearer ${token}`, ...headers } } }),
    );
    return client;
  }
  const post = (token: string, body: unknown, headers: Record<string, string> = {}) =>
    badged(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
      body: JSON.stringify(body),
    });
  const call = (name: string, args: unknown) => ({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });

  describe("who is let in", () => {
    test.each([
      ["an expired token", () => runToken({ iat: NOW / 1000 - 601, exp: NOW / 1000 - 1 })],
      ["a token for another destination", computerToken],
      ["a token whose user was swapped after signing", () => {
        const [header, , mac] = runToken().split(".");
        return `${header}.${runToken({ sub: "u-8" }).split(".")[1]}.${mac}`;
      }],
      ["a made-up token", () => "x.y.z"],
      ["the worker's old HMAC token", legacyHmacToken],
      ["the old MCP_TOKEN", () => "t".repeat(40)],
    ])("answers 401 to %s", async (_, make) => {
      const response = await post(make(), { jsonrpc: "2.0", id: 1, method: "tools/list" });
      expect(response.status).toBe(401);
      expect(fetchApi).not.toHaveBeenCalled();
    });

    test("a valid token acts only on the data of its user, whatever the request says", async () => {
      fetchApi.mockResolvedValue(reply([]));

      await post(runToken(), call("list_projects", {}), { "idempotency-key": "run-9:call-0", "x-auth-user-id": "owner-1" });

      const headers = (fetchApi.mock.calls[0] as [string, RequestInit])[1].headers as Record<string, string>;
      expect(headers.authorization).toBe(`Bearer ${runToken()}`);
      expect(headers["x-auth-user-id"]).toBeUndefined();
      expect(headers["x-braid-run-id"]).toBeUndefined();
    });
  });

  describe("the idempotency key of every call", () => {
    test("a tool call without the key, or with one from another run, is refused before reaching the API", async () => {
      const without = await post(runToken(), call("create_task", { name: "x" }));
      const other = await post(runToken(), call("create_task", { name: "x" }), { "idempotency-key": "run-1:call-1" });
      const malformed = await post(runToken(), call("create_task", { name: "x" }), { "idempotency-key": "run-9:with space" });

      expect([without.status, other.status, malformed.status]).toEqual([400, 400, 400]);
      expect(fetchApi).not.toHaveBeenCalled();
    });

    test("a JSON-RPC batch with more than one tools/call is refused with 400, because the calls would share one key (P12)", async () => {
      fetchApi.mockResolvedValue(reply({ taskId: "t-1" }, 201));
      const batch = [
        { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "create_task", arguments: { name: "A" } } },
        { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "create_task", arguments: { name: "B" } } },
      ];

      const response = await post(runToken(), batch, { "idempotency-key": "run-9:c1" });

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "one_tool_call_per_request" });
      expect(fetchApi).not.toHaveBeenCalled();
    });

    test("a batch with a single tools/call (plus other methods) still goes through", async () => {
      fetchApi.mockResolvedValue(reply([]));
      const one = [
        { jsonrpc: "2.0", id: 1, method: "tools/list" },
        { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "list_projects", arguments: {} } },
      ];
      expect((await post(runToken(), one, { "idempotency-key": "run-9:c1" })).status).toBe(200);
    });

    test("the tool list and the handshake do not need it", async () => {
      const response = await post(runToken(), { jsonrpc: "2.0", id: 1, method: "tools/list" });
      expect(response.status).toBe(200);
    });

    test("the key goes to the API as the tool call sent it, on creations, edits and the conversation actions", async () => {
      fetchApi.mockImplementation(async (_url, init) => (init?.method === "PATCH" ? new Response(null, { status: 204 }) : reply({ taskId: "t-1" }, 201)));
      const key = (n: string) => ({ "idempotency-key": `run-9:${n}` });

      await post(runToken(), call("create_task", { name: "Pintar" }), key("c1"));
      await post(runToken(), call("update_task", { taskId: "t-1", expectedRevision: 2, name: "Pintar a sala" }), key("c2"));
      await post(runToken(), call("set_conversation_project", { project: "Casa" }), key("c3"));

      const seen = fetchApi.mock.calls.map(([url, init]) => [init?.method, String(url).replace(authUrl, ""), (init?.headers as Record<string, string> | undefined)?.["idempotency-key"]]);
      expect(seen).toEqual([
        ["POST", "/api/tasks", "run-9:c1"],
        ["PATCH", "/api/tasks/t-1", "run-9:c2"],
        // A conversa e a da execucao: o id do turno e o da conversa para a API.
        ["PUT", "/api/requests/run-9/project", "run-9:c3"],
      ]);
    });

    test("the key of the call wins over one the model wrote, and the model is not asked for one", async () => {
      fetchApi.mockResolvedValue(reply({ taskId: "t-1" }, 201));
      const client = await connect();
      const { tools } = await client.listTools();
      for (const tool of tools) {
        expect(Object.keys(tool.inputSchema.properties ?? {}), tool.name).not.toContain("idempotencyKey");
        expect(Object.keys(tool.inputSchema.properties ?? {}), tool.name).not.toContain("conversationId");
      }
      await client.close();

      await post(runToken(), call("create_task", { name: "x", idempotencyKey: "do-modelo" }), { "idempotency-key": "run-9:c1" });
      expect(((fetchApi.mock.calls[0] as [string, RequestInit])[1].headers as Record<string, string>)["idempotency-key"]).toBe("run-9:c1");
    });
  });

  describe("deleting, only for a run whose agent may delete (ADR 0109)", () => {
    const DELETIONS = ["delete_artifact", "delete_recurrence", "delete_task"];
    const allowed = { [RUN_DELETE_HEADER]: RUN_DELETE_ALLOWED };
    const toolsOf = async (token: string, headers: Record<string, string> = {}) => {
      const client = await connect(token, headers);
      const { tools } = await client.listTools();
      await client.close();
      return tools;
    };
    const deletionsIn = (tools: readonly { name: string }[]) => tools.map((tool) => tool.name).filter((name) => name.startsWith("delete")).sort();

    test("the tools exist only with the header of the worker, and never for an access key", async () => {
      expect(deletionsIn(await toolsOf(runToken()))).toEqual([]);
      expect(deletionsIn(await toolsOf(runToken(), { [RUN_DELETE_HEADER]: "true" }))).toEqual([]);
      expect(deletionsIn(await toolsOf(`bak_${"a".repeat(43)}`, allowed))).toEqual([]);

      const tools = await toolsOf(runToken(), allowed);
      expect(deletionsIn(tools)).toEqual(DELETIONS);
      for (const tool of tools.filter(({ name }) => DELETIONS.includes(name))) expect(tool.annotations, tool.name).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    });

    test("without the header the call is refused before reaching the API", async () => {
      const response = await post(runToken(), call("delete_task", { id: "t-1" }), { "idempotency-key": "run-9:c1" });
      expect(await response.text()).toMatch(/not found/i);
      expect(fetchApi).not.toHaveBeenCalled();
    });

    test("deletes one item by its id, with the key of the call", async () => {
      fetchApi.mockImplementation(async () => new Response(null, { status: 204 }));
      const results = [];
      for (const [index, name] of DELETIONS.entries()) {
        results.push(await (await post(runToken(), call(name, { id: "a/b" }), { ...allowed, "idempotency-key": `run-9:c${index}` })).text());
      }

      const seen = fetchApi.mock.calls.map(([url, init]) => [init?.method, String(url).replace(authUrl, ""), init?.body, (init?.headers as Record<string, string> | undefined)?.["idempotency-key"]]);
      expect(seen).toEqual([
        ["DELETE", "/api/artifacts/a%2Fb", undefined, "run-9:c0"],
        ["DELETE", "/api/recurrences/a%2Fb", undefined, "run-9:c1"],
        ["DELETE", "/api/tasks/a%2Fb", undefined, "run-9:c2"],
      ]);
      for (const result of results) expect(result).toContain('\\"deleted\\":true');
    });

    test("an item already gone is an answer, not a failure; a refusal is a failure", async () => {
      fetchApi.mockResolvedValueOnce(reply({ error: "Task not found" }, 404));
      const gone = await (await post(runToken(), call("delete_task", { id: "t-1" }), { ...allowed, "idempotency-key": "run-9:c1" })).text();
      expect(gone).toContain('\\"deleted\\":false');
      expect(gone).not.toContain('"isError":true');

      fetchApi.mockResolvedValueOnce(reply({ error: "Forbidden" }, 403));
      const refused = await (await post(runToken(), call("delete_task", { id: "t-1" }), { ...allowed, "idempotency-key": "run-9:c2" })).text();
      expect(refused).toContain('"isError":true');
    });
  });

  describe("the project of the run", () => {
    const key = { "idempotency-key": "run-9:c1" };
    const bodyOfFirstCall = () => JSON.parse((fetchApi.mock.calls[0] as [string, RequestInit])[1].body as string) as Record<string, unknown>;

    test("fills the project of what is created, and the model's own choice wins", async () => {
      fetchApi.mockResolvedValue(reply({ taskId: "t-1" }, 201));

      await post(runToken(), call("create_task", { name: "Pintar" }), key);
      await post(runToken(), call("create_task", { name: "Pintar", projectId: "p-outro" }), { "idempotency-key": "run-9:c2" });
      await post(runToken(), call("create_artifact", { body: "Tintas" }), { "idempotency-key": "run-9:c3" });
      await post(runToken(), call("create_artifact", { body: "Tintas", taskIds: ["t-1"] }), { "idempotency-key": "run-9:c4" });
      await post(
        runToken(),
        call("create_recurrence", { name: "Regar", frequency: "daily", timeOfDay: "08:00", timeZone: "America/Sao_Paulo", startsOn: "2026-12-18" }),
        { "idempotency-key": "run-9:c5" },
      );

      const projects = fetchApi.mock.calls.map(([, init]) => {
        const body = JSON.parse(init?.body as string) as { projectId?: string; template?: { projectId?: string } };
        return body.template ? body.template.projectId : body.projectId;
      });
      // O artefato que ja nasce numa tarefa fica no projeto dela: a API decide.
      expect(projects).toEqual(["p-casa", "p-outro", "p-casa", undefined, "p-casa"]);
    });

    test("apply_changes takes the project of the run as the default of the whole batch", async () => {
      fetchApi.mockResolvedValue(reply({ replayed: false }, 200));

      await post(runToken(), call("apply_changes", { tasks: [{ name: "Almoco" }] }), key);

      expect(fetchApi.mock.calls[0]?.[0]).toBe(`${authUrl}/api/agent/changes`);
      expect(bodyOfFirstCall()).toEqual({ tasks: [{ name: "Almoco" }], projectId: "p-casa" });
      const headers = (fetchApi.mock.calls[0] as [string, RequestInit])[1].headers as Record<string, string>;
      expect(headers).toMatchObject({ "idempotency-key": "run-9:c1" });
      expect(headers["x-braid-run-id"]).toBeUndefined();
      expect(headers["x-auth-user-id"]).toBeUndefined();
    });

    test("a run without a project leaves it to the API", async () => {
      fetchApi.mockResolvedValue(reply({ taskId: "t-1" }, 201));
      await post(runToken({ prj: null }), call("create_task", { name: "Pintar" }), key);
      expect(bodyOfFirstCall()).toEqual({ name: "Pintar" });
    });
  });
});
