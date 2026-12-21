import { once } from "node:events";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { ApiClient } from "./api-client";
import { readConfig } from "./config";
import { createMcpHttpServer } from "./server";

const KEY = `bak_${"a".repeat(43)}`;

/** O `/mcp` chamado pelo auth com a chave de acesso de uma pessoa (ADR 0060): a API e chamada pelo auth, com a mesma chave. */
describe("the MCP called with a person's access key", () => {
  const config = readConfig({
    MCP_TOKEN: "t".repeat(40),
    AUTH_INTERNAL_SERVICE_KEY: "k".repeat(40),
    MCP_OWNER_USER_ID: "owner-1",
    API_SERVICE_URL: "http://api.test:3001",
    AUTH_SERVICE_URL: "http://auth.test:3002/",
  });
  const fetchApi = vi.fn<typeof fetch>();
  let server: Server;
  let client: Client;

  beforeAll(async () => {
    server = createMcpHttpServer(config, new ApiClient(config, fetchApi));
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${KEY}`, "x-auth-user-id": "someone-else", "x-braid-run-id": "made-up" } },
      }),
    );
  });
  afterAll(async () => {
    await client.close();
    server.close();
    await once(server, "close");
  });
  beforeEach(() => fetchApi.mockReset());

  test("calls the API through the auth with the same key, and names no identity of its own", async () => {
    fetchApi.mockResolvedValue(Response.json({ taskId: "t-1" }, { status: 201 }));

    await client.callTool({ name: "create_task", arguments: { name: "Pintar", idempotencyKey: "k-1" } });

    const [url, init] = fetchApi.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://auth.test:3002/api/tasks");
    expect(init.headers).toEqual({
      authorization: `Bearer ${KEY}`,
      "x-braid-via": "mcp",
      accept: "application/json",
      "content-type": "application/json",
      "idempotency-key": "k-1",
    });
  });

  test("the error that goes back to the model never carries the key, even if the answer repeats it", async () => {
    fetchApi.mockResolvedValue(Response.json({ error: `bad credential Bearer ${KEY}` }, { status: 400 }));

    const result = await client.callTool({ name: "list_projects", arguments: {} });

    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("API 400");
    expect(JSON.stringify(result.content)).not.toContain(KEY);
  });
});
