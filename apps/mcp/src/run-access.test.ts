import { createHmac, generateKeyPairSync, sign } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { ApiClient } from "./api-client";
import { type McpConfig, readConfig } from "./config";
import { createMcpHttpServer } from "./server";

const SECRET = "r".repeat(40);
const env = {
  MCP_TOKEN: "t".repeat(40),
  AUTH_INTERNAL_SERVICE_KEY: "k".repeat(40),
  MCP_OWNER_USER_ID: "owner-1",
  API_SERVICE_URL: "http://api.test:3001",
  AGENT_RUN_TOKEN_SECRET: SECRET,
};

function runToken(claims: Record<string, unknown> = {}, secret = SECRET): string {
  const payload = Buffer.from(
    JSON.stringify({ userId: "u-7", runId: "run-9", projectId: "p-casa", role: "organizador", exp: Math.floor(Date.now() / 1000) + 3600, ...claims }),
  ).toString("base64url");
  return `v1.${payload}.${createHmac("sha256", secret).update(`v1.${payload}`).digest("base64url")}`;
}

/** O token por execucao que o auth assina para o computador da pessoa (ADR 0061): assinatura boa, destino errado. */
function computerToken(): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const payload = { sub: "u-7", run: "run-9", role: "coder", prj: "p-casa", aud: "computer", iat: now, exp: now + 600, jti: "j" };
  const input = `${part({ alg: "EdDSA", typ: "run+jwt", kid: "k1" })}.${part(payload)}`;
  return `${input}.${sign(null, Buffer.from(input), generateKeyPairSync("ed25519").privateKey).toString("base64url")}`;
}

describe("the MCP serving an agent run (ADR 0053)", () => {
  let server: Server;
  let baseUrl: string;
  const config: McpConfig = readConfig(env);
  const fetchApi = vi.fn<typeof fetch>();

  beforeAll(async () => {
    server = createMcpHttpServer(config, new ApiClient(config, fetchApi));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });
  beforeEach(() => fetchApi.mockReset());

  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

  /** Um cliente MCP com o token da execucao; a chave de cada chamada e a do `callTool` (o servico a poe a cada chamada). */
  async function connect(token = runToken(), headers: Record<string, string> = {}): Promise<Client> {
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}`, ...headers } } }),
    );
    return client;
  }
  const post = (token: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
      body: JSON.stringify(body),
    });
  const call = (name: string, args: unknown) => ({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });

  describe("who is let in", () => {
    test.each([
      ["a token signed with another secret", () => runToken({}, "x".repeat(40))],
      ["an expired token", () => runToken({ exp: Math.floor(Date.now() / 1000) - 1 })],
      ["a token whose user was swapped after signing", () => {
        const [version, , mac] = runToken().split(".");
        return `${version}.${Buffer.from(JSON.stringify({ userId: "u-8", runId: "run-9", role: "organizador", exp: 9_999_999_999 })).toString("base64url")}.${mac}`;
      }],
      ["a made-up token", () => "v1.x.y"],
      ["the auth's run token for the person's computer", computerToken],
    ])("answers 401 to %s", async (_, make) => {
      const response = await post(make(), { jsonrpc: "2.0", id: 1, method: "tools/list" });
      expect(response.status).toBe(401);
      expect(fetchApi).not.toHaveBeenCalled();
    });

    test("answers 401 to a run token when the secret is not configured, and keeps the owner's token working", async () => {
      const { AGENT_RUN_TOKEN_SECRET: _unset, ...withoutSecret } = env;
      const bare = createMcpHttpServer(readConfig(withoutSecret), new ApiClient(readConfig(withoutSecret), fetchApi));
      await new Promise<void>((resolve) => bare.listen(0, "127.0.0.1", resolve));
      const url = `http://127.0.0.1:${(bare.address() as AddressInfo).port}/mcp`;
      const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" });
      const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
      try {
        expect((await fetch(url, { method: "POST", body, headers: { ...headers, authorization: `Bearer ${runToken()}` } })).status).toBe(401);
        expect((await fetch(url, { method: "POST", body, headers: { ...headers, authorization: `Bearer ${env.MCP_TOKEN}` } })).status).toBe(200);
      } finally {
        await new Promise((resolve) => bare.close(resolve));
      }
    });

    test("a valid token acts only on the data of its user, whatever the request says", async () => {
      fetchApi.mockResolvedValue(reply([]));

      await post(runToken(), call("list_projects", {}), { "idempotency-key": "run-9:call-0", "x-auth-user-id": "owner-1" });

      const headers = (fetchApi.mock.calls[0] as [string, RequestInit])[1].headers as Record<string, string>;
      expect(headers["x-auth-user-id"]).toBe("u-7");
      expect(headers["x-braid-run-id"]).toBe("run-9");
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

    test("a batch with a single tools/call (plus other methods) still goes through, and the owner's batches are not touched", async () => {
      fetchApi.mockResolvedValue(reply([]));
      const one = [
        { jsonrpc: "2.0", id: 1, method: "tools/list" },
        { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "list_projects", arguments: {} } },
      ];
      expect((await post(runToken(), one, { "idempotency-key": "run-9:c1" })).status).toBe(200);

      const twoForTheOwner = [
        { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_projects", arguments: {} } },
        { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "list_projects", arguments: {} } },
      ];
      expect((await post(env.MCP_TOKEN, twoForTheOwner)).status).toBe(200);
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

      const seen = fetchApi.mock.calls.map(([url, init]) => [init?.method, String(url).replace("http://api.test:3001", ""), (init?.headers as Record<string, string> | undefined)?.["idempotency-key"]]);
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

      expect(fetchApi.mock.calls[0]?.[0]).toBe("http://api.test:3001/api/agent/changes");
      expect(bodyOfFirstCall()).toEqual({ tasks: [{ name: "Almoco" }], projectId: "p-casa" });
      const headers = (fetchApi.mock.calls[0] as [string, RequestInit])[1].headers as Record<string, string>;
      expect(headers).toMatchObject({ "idempotency-key": "run-9:c1", "x-braid-run-id": "run-9", "x-auth-user-id": "u-7" });
    });

    test("a run without a project leaves it to the API", async () => {
      fetchApi.mockResolvedValue(reply({ taskId: "t-1" }, 201));
      await post(runToken({ projectId: undefined }), call("create_task", { name: "Pintar" }), key);
      expect(bodyOfFirstCall()).toEqual({ name: "Pintar" });
    });
  });
});
