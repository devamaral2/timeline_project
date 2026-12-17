import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startTestService, RawClient, startOf, type RunningService } from "../testing";
import { parseMcpConfig, type McpServerSpec } from "./config";
import { loadPiMcp } from "./pi-mcp";
import type { McpRuntime } from "./runtime";
import { ToolListCache } from "./tool-list-cache";

const FAKE_STDIO = resolve(__dirname, "testing/fake-stdio-server.mjs");

const specsOf = async (servers: Record<string, unknown>): Promise<Map<string, McpServerSpec>> =>
  parseMcpConfig({ mcpServers: servers }, (await loadPiMcp()).validateMcpServerConfig);

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
async function waitUntilDead(...pids: number[]): Promise<void> {
  const deadline = Date.now() + 5000;
  while (pids.some(isAlive)) {
    if (Date.now() > deadline) throw new Error(`still alive: ${pids.filter(isAlive).join(", ")}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

let running: RunningService | undefined;
afterEach(async () => {
  await running?.close();
  running = undefined;
});

async function serviceWith(servers: Record<string, unknown>, env: Record<string, string> = {}, extra: Partial<McpRuntime> = {}) {
  const mcp: McpRuntime = { specs: await specsOf(servers), env, cache: new ToolListCache(), connectTimeoutMs: 1500, closeTimeoutMs: 1000, ...extra };
  running = await startTestService({ mcp, persistedTimeoutMs: 2000 });
  return running;
}

describe("a montagem que falha depois do mcp (P9)", () => {
  it("se o workspace nao monta, os servidores stdio que ja subiram morrem antes de o erro subir", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mcp-session-pids-"));
    try {
      const pidFile = join(dir, "pids.json");
      const mcp: McpRuntime = {
        specs: await specsOf({ proc: { command: process.execPath, args: [FAKE_STDIO], env: { FAKE_PID_FILE: "${PID_FILE}" } } }),
        env: { PID_FILE: pidFile },
        cache: new ToolListCache(),
        connectTimeoutMs: 1500,
        closeTimeoutMs: 1000,
        serversFor: () => ["proc"],
      };
      // A raiz do workspace nao existe: `createWorkspaceCapability` lanca depois de o `mcp` ja estar de pe.
      running = await startTestService({ mcp, persistedTimeoutMs: 2000, roleEnvironment: { workspace: true }, workspace: { root: join(dir, "nao-existe") } });
      running.faux.faux.setResponses([running.faux.ai.fauxAssistantMessage("nunca chega")]);
      const client = await RawClient.connect(running.url);

      client.send(startOf({ capabilities: ["mcp", "workspace"] }));
      const end = await client.untilEnd();

      expect(end).toMatchObject({ reason: "error" });
      const { server, grandchild } = JSON.parse(await readFile(pidFile, "utf8")) as { server: number; grandchild: number };
      await waitUntilDead(server, grandchild);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("a capability mcp na execucao", () => {
  it("sobe so os servidores do papel; um fora do ar e outro sem variavel viram capability.unavailable e a execucao termina done", async () => {
    const service = await serviceWith(
      { proc: { command: process.execPath, args: [FAKE_STDIO] }, exa: { url: "https://mcp.exa.example/mcp", headers: { "x-api-key": "${EXA_API_KEY}" } }, down: { url: "http://127.0.0.1:1/mcp" } },
      {},
      { serversFor: () => ["proc", "exa", "down"] },
    );
    service.faux.faux.setResponses([service.faux.ai.fauxAssistantMessage("pronto")]);
    const client = await RawClient.connect(service.url);

    client.send(startOf({ capabilities: ["mcp"] }));
    const end = await client.untilEnd();

    expect(end).toMatchObject({ reason: "done" });
    const updates = client.of("update").map((message) => message.update);
    expect(updates).toContainEqual({ type: "mcp.connected", server: "proc", tools: 5 });
    expect(updates).toContainEqual({ type: "capability.unavailable", name: "mcp:exa", reason: "missing_env: EXA_API_KEY" });
    expect(updates.find((update) => update.type === "capability.unavailable" && update.name === "mcp:down")).toMatchObject({ reason: expect.stringMatching(/^connect_failed/) });
  });

  it("o agente chama a tool do servidor, e depois do fim da execucao nenhum processo stdio sobra", async () => {
    const service = await serviceWith({ proc: { command: process.execPath, args: [FAKE_STDIO] } }, {}, { serversFor: () => ["proc"] });
    const { faux, ai } = service.faux;
    faux.setResponses([
      ai.fauxAssistantMessage([ai.fauxToolCall("mcp__proc__pids", {}, { id: "call-1" })], { stopReason: "toolUse" }),
      ai.fauxAssistantMessage("feito"),
    ]);
    const client = await RawClient.connect(service.url);

    client.send(startOf({ capabilities: ["mcp"] }));
    const first = await client.untilAssistant();
    client.send({ type: "persisted", seq: first.seq });
    client.send({ type: "persisted", seq: first.seq + 1 });
    client.send({ type: "persisted", seq: first.seq + 2 });
    expect(await client.untilEnd()).toMatchObject({ reason: "done" });

    const result = client.of("message").map((message) => message.message as { role: string; content?: { text?: string }[] }).find((message) => message.role === "toolResult");
    const { server, grandchild } = JSON.parse(result?.content?.[0]?.text ?? "{}") as { server: number; grandchild: number };
    expect(server).toBeGreaterThan(0);
    await waitUntilDead(server, grandchild);
  });

  it("o cancelamento no meio de uma chamada que nao volta nao deixa processo stdio", async () => {
    const service = await serviceWith({ proc: { command: process.execPath, args: [FAKE_STDIO] } }, {}, { serversFor: () => ["proc"] });
    const { faux, ai } = service.faux;
    faux.setResponses([
      ai.fauxAssistantMessage([ai.fauxToolCall("mcp__proc__pids", {}, { id: "call-1" })], { stopReason: "toolUse" }),
      ai.fauxAssistantMessage([ai.fauxToolCall("mcp__proc__hang", {}, { id: "call-2" })], { stopReason: "toolUse" }),
    ]);
    const client = await RawClient.connect(service.url);
    client.send(startOf({ capabilities: ["mcp"] }));
    const first = await client.untilAssistant();
    client.send({ type: "persisted", seq: first.seq });
    const pidsResult = await client.until(
      (message): message is Extract<typeof message, { type: "message" }> => message.type === "message" && message.message.role === "toolResult",
    );
    const { server, grandchild } = JSON.parse((pidsResult.message as unknown as { content: { text: string }[] }).content[0].text) as { server: number; grandchild: number };
    client.send({ type: "persisted", seq: pidsResult.seq });
    const second = await client.until(
      (message): message is Extract<typeof message, { type: "message" }> => message.type === "message" && message.seq === pidsResult.seq + 1,
    );
    client.send({ type: "persisted", seq: second.seq });
    await new Promise((resolve) => setTimeout(resolve, 100));

    client.send({ type: "cancel", reason: "cancelled" });

    expect(await client.untilEnd()).toMatchObject({ reason: "cancelled" });
    await waitUntilDead(server, grandchild);
  });

  it("cancelar enquanto o servidor ainda conecta nao deixa nada", async () => {
    const service = await serviceWith({ proc: { command: process.execPath, args: [FAKE_STDIO] } }, {}, { serversFor: () => ["proc"], connectTimeoutMs: 20_000 });
    service.faux.faux.setResponses([service.faux.ai.fauxAssistantMessage("x")]);
    const client = await RawClient.connect(service.url);

    client.send(startOf({ capabilities: ["mcp"] }));
    client.send({ type: "cancel", reason: "cancelled" });

    expect(await client.untilEnd()).toMatchObject({ reason: "cancelled" });
  });

  it("sem mcp em capabilities, nenhum servidor sobe", async () => {
    const service = await serviceWith({ proc: { command: process.execPath, args: [FAKE_STDIO] } }, {}, { serversFor: () => ["proc"] });
    service.faux.faux.setResponses([service.faux.ai.fauxAssistantMessage("oi")]);
    const client = await RawClient.connect(service.url);

    client.send(startOf({ capabilities: [] }));
    await client.untilEnd();

    expect(client.of("update").filter((message) => message.update.type.startsWith("mcp") || message.update.type === "capability.unavailable")).toEqual([]);
  });

  it("por padrao, o braid fica de fora: as tools dele sao da capability app, nao desta", async () => {
    const service = await serviceWith(
      { proc: { command: process.execPath, args: [FAKE_STDIO] }, braid: { url: "http://127.0.0.1:1/mcp", prefixTools: false } },
    );
    service.faux.faux.setResponses([service.faux.ai.fauxAssistantMessage("oi")]);
    const client = await RawClient.connect(service.url);

    client.send(startOf({ capabilities: ["mcp"] }));
    await client.untilEnd();

    const updates = client.of("update").map((message) => message.update);
    expect(updates).toContainEqual({ type: "mcp.connected", server: "proc", tools: 5 });
    expect(JSON.stringify(updates)).not.toContain("braid");
  });
});
