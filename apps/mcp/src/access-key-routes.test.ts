import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ACCESS_KEY_ROUTES, accessKeyAllows } from "@repo/contracts/access-key";
import { expect, it } from "vitest";
import { ApiClient } from "./api-client";
import { readConfig } from "./config";
import { createMcpHttpServer } from "./server";
import { badgedFetch, testAuthKeys } from "./testing/badges";

/**
 * O alcance da chave de acesso (ADR 0060) e exatamente o que as ferramentas chamam: uma ferramenta nova sem caso aqui, uma
 * rota chamada fora da lista ou uma rota da lista que nenhuma ferramenta chama derrubam o teste.
 */

const at = "2026-12-21T10:00:00-03:00";

const CALLS: Record<string, Record<string, unknown>> = {
  create_task: { name: "t", idempotencyKey: "k" },
  apply_changes: { tasks: [{ name: "t" }], idempotencyKey: "k" },
  create_artifact: { body: "texto", idempotencyKey: "k" },
  save_whatsapp_summary: { title: "t", markdown: "## Grupo\n\n### Item" },
  save_sleep_night: { date: "2026-12-21", trackedSleepTime: 400, score: 80, idempotencyKey: "k" },
  save_workout: { type: "free_training", startedAt: at, durationSeconds: 600, idempotencyKey: "k" },
  create_recurrence: { name: "r", frequency: "daily", timeOfDay: "07:00", timeZone: "America/Sao_Paulo", startsOn: "2026-12-21", idempotencyKey: "k" },
  list_agenda_tasks: {},
  search_places: { query: "hospital" },
  list_tracked_tasks: {},
  list_artifacts: {},
  list_projects: {},
  create_project: { name: "Casa" },
  create_scheduled_task: { name: "s", instruction: "faca", mode: "repeat", frequency: "daily", time: "07:00", idempotencyKey: "k" },
  list_recurrences: {},
  set_conversation_project: { conversationId: "c", project: "Casa" },
  send_conversation_to_review: { conversationId: "c" },
  get_task: { id: "a" },
  get_artifact: { id: "a" },
  get_recurrence: { id: "a" },
  update_task: { taskId: "a", expectedRevision: 1, name: "n" },
  update_artifact: { artifactId: "a", expectedRevision: 1, body: "novo" },
  update_recurrence: { recurrenceId: "a", expectedRevision: 1, timeOfDay: "08:00" },
};

it("cada ferramenta chama só rotas do alcance da chave de acesso, e o alcance não tem rota a mais", async () => {
  const KEY = `bak_${"a".repeat(43)}`;
  const config = readConfig({ AUTH_SERVICE_URL: "http://api.test" });
  const calls: { method: string; path: string }[] = [];
  const fetchApi: typeof fetch = async (input, init) => {
    const method = init?.method ?? "GET";
    const path = new URL(String(input)).pathname;
    calls.push({ method, path });
    // O nome que ja existe manda o `create_project` ler a lista, o outro caminho dele.
    if (method === "POST" && path === "/api/projects") return new Response("{}", { status: 409 });
    if (method === "GET" && path === "/api/projects") return Response.json([{ id: "p", name: "Casa" }]);
    return Response.json({ taskId: "s", type: "text" });
  };
  const server = createMcpHttpServer(config, new ApiClient(config, fetchApi), { keys: testAuthKeys });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address: AddressInfo = server.address() as AddressInfo;
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${address.port}/mcp`), {
      fetch: badgedFetch(),
      requestInit: { headers: { authorization: `Bearer ${KEY}` } },
    }),
  );

  const { tools } = await client.listTools();
  expect(tools.map((tool) => tool.name).sort()).toEqual(Object.keys(CALLS).sort());
  for (const [name, args] of Object.entries(CALLS)) {
    const before = calls.length;
    const result = await client.callTool({ name, arguments: args });
    expect(result.isError, `${name}: ${JSON.stringify(result.content)}`).toBeFalsy();
    for (const call of calls.slice(before)) {
      expect(accessKeyAllows(call.method, call.path), `${name}: ${call.method} ${call.path}`).toBe(true);
    }
  }

  const unused = ACCESS_KEY_ROUTES.filter(
    (route) => !calls.some((call) => call.method === route.method && new RegExp(`^${route.path.replace(/:\w+/g, "[^/]+")}$`).test(call.path)),
  );
  expect(unused).toEqual([]);

  await client.close();
  server.close();
  await once(server, "close");
});
