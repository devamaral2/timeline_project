import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentsStore, openAgentsDatabase, openUpToDateAgentsDatabase } from "@repo/agents/store";
import { MCP_BODY_LIMIT_BYTES } from "@repo/contracts/access-key";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { unframeContent } from "@repo/runtime/content-frame";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApiTestApp, trustAuth, type ApiTestApp } from "../../apps/api/src/testing/create-api-test-app";
import { seedPerson, signIn, type Person } from "../../apps/auth/src/testing/access-key-fixtures";
import { createTestApp, type TestApp } from "../../apps/auth/src/testing/create-test-app";
import { type McpConfig, readConfig } from "../../apps/mcp/src/config";
import { createMcpHttpServer } from "../../apps/mcp/src/server";
import { Client, StreamableHTTPClientTransport } from "../../apps/mcp/src/testing/mcp-client";

/**
 * O MCP do app atras do auth (ADR 0060), com um cliente MCP de verdade e duas pessoas: agente, auth, MCP, auth e API. O agente
 * de cada uma so tem a chave dela, e o MCP nao tem segredo nem id de pessoa nesse caminho.
 */

let ctx: SqliteTestContext;
let dir: string;
let agentsDatabasePath: string;
let agents: AgentsStore;
let api: ApiTestApp;
let auth: TestApp;
let mcp: Server;
let places: Server;
let mcpConfig: McpConfig;

type Keyed = Person & { key: string; keyId: string; client: Client };

let ana: Keyed;
let bruno: Keyed;
const clients: Client[] = [];
/** Tudo o que o auth, a API e o MCP escreveram no console: nenhuma chave pode aparecer ai. */
const printed: string[] = [];

const listen = async (server: Server): Promise<string> => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

async function createKey(person: Person, name: string): Promise<{ id: string; key: string }> {
  const response = await fetch(`${auth.url}/auth/access-keys`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${person.accessToken}` },
    body: JSON.stringify({ name }),
  });
  expect(response.status).toBe(201);
  return (await response.json()) as { id: string; key: string };
}

/** Um cliente MCP de verdade no endereco publico, com a chave no `Authorization` como o Claude Code e o Codex a mandam. */
async function connect(key: string, headers: Record<string, string> = {}): Promise<Client> {
  const client = new Client({ name: "agente-de-teste", version: "0.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${auth.url}/mcp`), { requestInit: { headers: { authorization: `Bearer ${key}`, ...headers } } }),
  );
  clients.push(client);
  return client;
}

async function personWithClient(label: string): Promise<Keyed> {
  const person = await signIn(auth, await seedPerson(auth.core.database, label));
  const { id, key } = await createKey(person, `agente de ${label}`);
  return { ...person, key, keyId: id, client: await connect(key) };
}

/** As ferramentas que algum caso chamou: no fim, tem de ser todas. */
const called = new Set<string>();

async function tool(client: Client, name: string, args: Record<string, unknown> = {}): Promise<{ isError: boolean; text: string }> {
  called.add(name);
  const result = await client.callTool({ name, arguments: args });
  return { isError: result.isError === true, text: (result.content as { text: string }[])[0]?.text ?? "" };
}

/** A chamada que tem de dar certo, ja lida: o registro de origem `tool` volta emoldurado pelo MCP (ADR 0082). */
async function ok<T = Record<string, unknown>>(client: Client, name: string, args: Record<string, unknown> = {}): Promise<T> {
  const answer = await tool(client, name, args);
  expect(answer.isError, `${name}: ${answer.text}`).toBe(false);
  return JSON.parse(unframeContent(answer.text)) as T;
}

/** Uma conversa de chat da pessoa, como o worker a deixa: a chave de acesso nao cria conversa. */
async function conversationOf(userId: string): Promise<string> {
  const { conversation } = await agents.conversations.create({ userId });
  await agents.enqueueTurn(conversation.id, { userId, turnId: randomUUID(), payload: { text: "oi", route: "steps" } });
  return conversation.id;
}

type Entity = { id: string; name: string; revision: number; createdByRunId?: string; data?: { body?: string } };

interface Owned {
  project: string;
  task: string;
  artifact: string;
  recurrence: string;
  scheduled: string;
  conversation: string;
}

const RULE = { frequency: "daily", timeOfDay: "07:00", timeZone: "America/Sao_Paulo", startsOn: "2099-03-02" };

/** O dia de uma pessoa inteiro pelo MCP: cada ferramenta cria, le ou altera algo dela, e a leitura confere. */
async function everyTool(person: Keyed, mark: string): Promise<Owned> {
  const { client } = person;
  const project = await ok<{ id: string; created: boolean }>(client, "create_project", { name: `Projeto de ${mark}` });
  expect(project.created).toBe(true);
  expect((await ok<{ id: string }[]>(client, "list_projects")).map((item) => item.id)).toContain(project.id);

  const { taskId } = await ok<{ taskId: string }>(client, "create_task", {
    name: `Tarefa de ${mark}`,
    status: "todo",
    projectId: project.id,
    startedAt: "2099-03-02T09:00:00-03:00",
    idempotencyKey: "tarefa",
  });
  const task = await ok<Entity>(client, "get_task", { id: taskId });
  expect(task).toMatchObject({ name: `Tarefa de ${mark}` });
  await ok(client, "update_task", { taskId, expectedRevision: task.revision, name: `Tarefa alterada de ${mark}` });
  expect(await ok<Entity>(client, "get_task", { id: taskId })).toMatchObject({ name: `Tarefa alterada de ${mark}` });
  expect(JSON.stringify(await ok(client, "list_tracked_tasks"))).toContain(`Tarefa alterada de ${mark}`);
  expect(JSON.stringify(await ok(client, "list_agenda_tasks", { from: "2099-03-01T00:00:00-03:00" }))).toContain(`Tarefa alterada de ${mark}`);

  const { artifactId } = await ok<{ artifactId: string }>(client, "create_artifact", {
    name: `Nota de ${mark}`,
    body: `segredo de ${mark}`,
    idempotencyKey: "nota",
  });
  const artifact = await ok<Entity>(client, "get_artifact", { id: artifactId });
  await ok(client, "update_artifact", { artifactId, expectedRevision: artifact.revision, body: `segredo alterado de ${mark}` });
  expect((await ok<Entity>(client, "get_artifact", { id: artifactId })).data?.body).toBe(`segredo alterado de ${mark}`);
  expect(JSON.stringify(await ok(client, "list_artifacts"))).toContain(`Nota de ${mark}`);

  await ok(client, "apply_changes", {
    tasks: [{ name: `Lote de ${mark}`, status: "todo" }],
    notes: [{ name: `Nota do lote de ${mark}`, content: "texto", taskIndex: 0 }],
    idempotencyKey: "lote",
  });
  expect(JSON.stringify(await ok(client, "list_tracked_tasks"))).toContain(`Lote de ${mark}`);

  await ok(client, "save_whatsapp_summary", { title: `Conversas de ${mark}`, markdown: "Resumo.\n\n## Familia\n\n### Mae\n\nLigou." });
  await ok(client, "save_sleep_night", { date: "2026-12-02", trackedSleepTime: 400, score: 80, bedtime: "23:00", wakeTime: "06:00", idempotencyKey: "sono" });
  await ok(client, "save_workout", { type: "free_training", startedAt: "2027-03-02T07:00:00-03:00", durationSeconds: 600, idempotencyKey: "treino" });
  const saved = JSON.stringify(await ok(client, "list_artifacts"));
  for (const type of ["whatsapp_summary", "sleep", "free_training"]) expect(saved).toContain(type);

  const { recurrenceId } = await ok<{ recurrenceId: string }>(client, "create_recurrence", { name: `Série de ${mark}`, ...RULE, idempotencyKey: "serie" });
  const series = await ok<Entity>(client, "get_recurrence", { id: recurrenceId });
  await ok(client, "update_recurrence", { recurrenceId, expectedRevision: series.revision, timeOfDay: "08:00" });
  expect(await ok(client, "get_recurrence", { id: recurrenceId })).toMatchObject({ timeOfDay: "08:00" });
  expect(JSON.stringify(await ok(client, "list_recurrences"))).toContain(recurrenceId);

  const scheduled = await ok<{ taskId: string; status: string }>(client, "create_scheduled_task", {
    name: `Resumo de ${mark}`,
    instruction: "Resuma o dia",
    mode: "repeat",
    frequency: "daily",
    time: "07:00",
    date: "2099-03-02",
    idempotencyKey: "agendada",
  });
  // A leitura da regra, que so vem se o `GET` da tarefa agendada passar pelo auth.
  // Criada por chave, ela espera a pessoa ativar e nao tem proxima execucao (ADR 0081).
  expect(scheduled).toMatchObject({ status: "awaiting_activation", schedule: expect.anything() });
  expect(scheduled).not.toHaveProperty("nextRunAt");

  const conversation = await conversationOf(person.id);
  expect(await ok(client, "set_conversation_project", { conversationId: conversation, project: `Projeto de ${mark}` })).toMatchObject({ moved: true });
  expect(await ok(client, "send_conversation_to_review", { conversationId: conversation })).toMatchObject({ choice: "to_review" });

  expect(JSON.stringify(await ok(client, "search_places", { query: "hospital" }))).toContain("Hospital");

  return { project: project.id, task: taskId, artifact: artifactId, recurrence: recurrenceId, scheduled: scheduled.taskId, conversation };
}

beforeAll(async () => {
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void printed.push(args.map(String).join(" ")));
  }
  for (const stream of [process.stdout, process.stderr]) {
    const write = stream.write.bind(stream);
    vi.spyOn(stream, "write").mockImplementation(((chunk: unknown, ...rest: never[]) => {
      printed.push(String(chunk));
      return write(chunk as string, ...rest);
    }) as typeof stream.write);
  }

  ctx = await createSqliteTestContext();
  dir = mkdtempSync(join(tmpdir(), "mcp-gateway-"));
  agentsDatabasePath = join(dir, "agents.sqlite");
  openAgentsDatabase(agentsDatabasePath).close();
  places = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ features: [{ properties: { name: "Hospital", city: "Belo Horizonte" } }] }));
  });
  const trust = trustAuth();
  api = await createApiTestApp(
    { API_DATABASE_PATH: ctx.path, PLACES_SEARCH_URL: await listen(places) },
    { agentsDatabasePath, alsoTrust: trust.keys },
  );
  agents = new AgentsStore(openUpToDateAgentsDatabase(agentsDatabasePath));

  // O MCP nao tem segredo proprio: com a chave de acesso ele so fala com o auth.
  mcpConfig = readConfig({ AUTH_SERVICE_URL: "http://127.0.0.1:1" });
  mcp = createMcpHttpServer(mcpConfig);
  auth = await createTestApp({ API_SERVICE_URL: api.url, MCP_SERVICE_URL: await listen(mcp) }, { ensureSigningKey: true });
  mcpConfig.AUTH_SERVICE_URL = auth.url;
  trust.follow(auth.url);
  ana = await personWithClient("ana");
  bruno = await personWithClient("bruno");
}, 120_000);

afterAll(async () => {
  for (const client of clients) await client.close();
  await auth?.close();
  for (const server of [mcp, places]) await new Promise((resolve) => server?.close(resolve));
  agents?.database.close();
  await api?.close();
  await ctx?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

/** O pedido do MCP como bytes, para o teste escolher o tamanho e os cabecalhos. */
const post = (key: string | undefined, body: string, headers: Record<string, string> = {}) =>
  fetch(`${auth.url}/mcp`, {
    method: "POST",
    headers: {
      ...(key ? { authorization: `Bearer ${key}` } : {}),
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...headers,
    },
    body,
  });

const toolCall = (name: string, args: Record<string, unknown>) =>
  JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });

const LIST_TOOLS = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" });

describe("o MCP do app atras do auth, com a chave de acesso", () => {
  let hers: Owned;
  let his: Owned;

  it("duas pessoas usam todas as ferramentas ao mesmo tempo, cada uma sobre o que e dela", async () => {
    [hers, his] = await Promise.all([everyTool(ana, "Ana"), everyTool(bruno, "Bruno")]);

    const { tools } = await ana.client.listTools();
    expect([...called].sort()).toEqual(tools.map((entry) => entry.name).sort());
  }, 60_000);

  it.each([
    ["Bruno", "Ana", () => bruno, () => hers],
    ["Ana", "Bruno", () => ana, () => his],
  ])("%s não lê nem altera nada de %s", async (self, other, who, theirs) => {
    const { client } = who();
    const target = theirs();
    const before = await Promise.all(
      (["task", "artifact", "recurrence"] as const).map((kind) => ok<Entity>((other === "Ana" ? ana : bruno).client, `get_${kind}`, { id: target[kind] })),
    );
    const [task, artifact, series] = before as [Entity, Entity, Entity];

    for (const [name, args] of [
      ["get_task", { id: target.task }],
      ["get_artifact", { id: target.artifact }],
      ["get_recurrence", { id: target.recurrence }],
      ["update_task", { taskId: target.task, expectedRevision: task.revision, name: "invadida" }],
      ["update_artifact", { artifactId: target.artifact, expectedRevision: artifact.revision, body: "invadida" }],
      ["update_recurrence", { recurrenceId: target.recurrence, expectedRevision: series.revision, timeOfDay: "09:00" }],
      ["set_conversation_project", { conversationId: target.conversation, project: `Projeto de ${self}` }],
      ["send_conversation_to_review", { conversationId: target.conversation }],
      ["create_task", { name: "no projeto alheio", projectId: target.project, idempotencyKey: "invasao-1" }],
      ["create_artifact", { body: "na tarefa alheia", taskIds: [target.task], idempotencyKey: "invasao-2" }],
      ["apply_changes", { taskEdits: [{ id: target.task, name: "invadida" }], idempotencyKey: "invasao-3" }],
    ] as const) {
      const answer = await tool(client, name, args);
      expect(answer.isError, `${name}: ${answer.text}`).toBe(true);
      expect(answer.text, name).not.toContain(`de ${other}`);
    }

    const seen = JSON.stringify(
      await Promise.all(
        ["list_projects", "list_tracked_tasks", "list_agenda_tasks", "list_artifacts", "list_recurrences"].map((name) => ok(client, name)),
      ),
    );
    for (const value of [...Object.values(target), `de ${other}`]) expect(seen).not.toContain(value);

    const owner = other === "Ana" ? ana : bruno;
    const after = await Promise.all(
      (["task", "artifact", "recurrence"] as const).map((kind) => ok<Entity>(owner.client, `get_${kind}`, { id: target[kind] })),
    );
    expect(after).toEqual(before);
  });

  it("um texto perto do teto do MCP chega inteiro à API; acima dele, 413", async () => {
    const message = (body: string, key: string) => toolCall("create_artifact", { name: "grande", body, idempotencyKey: key });
    const room = MCP_BODY_LIMIT_BYTES - Buffer.byteLength(message("", "teto-1"));

    const fits = await post(ana.key, message("a".repeat(room), "teto-1"));
    expect(fits.status).toBe(200);
    const { result } = (await fits.json()) as { result: { isError?: boolean; content: { text: string }[] } };
    expect(result.isError, result.content[0]?.text).toBeFalsy();
    const { artifactId } = JSON.parse(result.content[0]?.text ?? "") as { artifactId: string };
    const stored = await ok<Entity>(ana.client, "get_artifact", { id: artifactId });
    expect(stored.data?.body).toBe("a".repeat(room));

    // A volta tambem: o texto quase no teto e reescrito, e a escrita passa pelo auth com o mesmo tamanho.
    await ok(ana.client, "update_artifact", { artifactId, expectedRevision: stored.revision, body: "b".repeat(room - 200) });
    expect((await ok<Entity>(ana.client, "get_artifact", { id: artifactId })).data?.body).toBe("b".repeat(room - 200));

    const tooBig = await post(ana.key, message("a".repeat(room + 1), "teto-2"));
    expect(tooBig.status).toBe(413);
  });

  it("cabeçalho de identidade ou de execução inventado pelo cliente não muda o que é gravado, pelo /mcp e pelo /api", async () => {
    const forged = {
      "x-auth-user-id": bruno.id,
      "x-auth-session-id": "s",
      "x-auth-gateway-key": "k".repeat(40),
      "x-auth-credential": "session",
      "x-braid-run-id": "execucao-inventada",
      "x-auth-badge": "forjado.forjado.forjado",
    };
    const client = await connect(ana.key, forged);
    const viaMcp = await ok<{ taskId: string }>(client, "create_task", { name: "forjada pelo mcp", status: "todo", idempotencyKey: "forjada" });

    const viaApi = await Promise.all(
      [ana.key, ana.accessToken].map(async (credential, index) => {
        const response = await fetch(`${auth.url}/api/tasks`, {
          method: "POST",
          headers: { ...forged, authorization: `Bearer ${credential}`, "content-type": "application/json" },
          body: JSON.stringify({ name: `forjada pelo api ${index}`, status: "todo" }),
        });
        expect(response.status).toBe(201);
        return ((await response.json()) as { taskId: string }).taskId;
      }),
    );

    for (const id of [viaMcp.taskId, ...viaApi]) {
      expect((await ok<Entity>(ana.client, "get_task", { id })).createdByRunId).toBeUndefined();
      expect((await tool(bruno.client, "get_task", { id })).isError).toBe(true);
    }
  });

  it("só a chave de acesso entra no /mcp: sem credencial, sessão, link da agenda e chave inventada são 401", async () => {
    const shared = await fetch(`${auth.url}/auth/share-link`, { method: "POST", headers: { authorization: `Bearer ${ana.accessToken}` } });
    expect(shared.status).toBe(201);
    const link = (await shared.json()) as { token: string };

    expect((await post(undefined, LIST_TOOLS)).status).toBe(401);
    expect((await post(undefined, LIST_TOOLS, { "x-braid-share-token": link.token })).status).toBe(401);
    for (const credential of [ana.accessToken, link.token, "m".repeat(40), `bak_${"z".repeat(43)}`, `bdk_${"z".repeat(43)}`]) {
      expect((await post(credential, LIST_TOOLS)).status).toBe(401);
    }
    expect((await post(ana.key, LIST_TOOLS)).status).toBe(200);
  });

  it.each([
    ["revogada", async (person: Keyed) => {
      const response = await fetch(`${auth.url}/auth/access-keys/${person.keyId}`, {
        method: "DELETE",
        headers: { authorization: `Bearer ${person.accessToken}` },
      });
      expect(response.status).toBe(204);
    }],
    ["vencida", async (person: Keyed) => {
      await auth.core.database.query("UPDATE device_keys SET expires_at = $2 WHERE id = $1", [person.keyId, new Date(Date.now() - 1000)]);
    }],
    ["de pessoa suspensa", async (person: Keyed) => {
      await auth.core.database.query("UPDATE users SET status = 'suspended' WHERE id = $1", [person.id]);
    }],
  ])("chave %s recebe 401 no /mcp, entre duas chamadas da mesma conversa", async (label, cut) => {
    const person = await personWithClient(`recusa-${label.replaceAll(" ", "-")}`);
    await ok(person.client, "list_projects");

    await cut(person);

    await expect(person.client.callTool({ name: "list_projects", arguments: {} })).rejects.toMatchObject({ code: 401 });
    expect((await post(person.key, LIST_TOOLS)).status).toBe(401);
  });

  it("a chave não aparece em log nem no erro que volta ao modelo", async () => {
    const refused = await tool(ana.client, "get_task", { id: "nao-existe" });
    expect(refused.isError).toBe(true);
    expect((await post(`bak_${"q".repeat(43)}`, LIST_TOOLS)).status).toBe(401);
    expect((await post(ana.key, "{quebrado")).status).toBe(400);

    const logged = `${JSON.stringify(auth.logger.records)}\n${printed.join("\n")}\n${refused.text}`;
    expect(auth.logger.records.length).toBeGreaterThan(0);
    for (const secret of [ana.key, bruno.key, "bak_"]) expect(logged).not.toContain(secret);
  });
});
