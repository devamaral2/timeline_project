import { frameContent } from "@repo/runtime/content-frame";
import { parseAgentRunUpdateData } from "@repo/contracts/agent-runs";
import { afterEach, describe, expect, it } from "vitest";
import { parseMcpConfig } from "../../apps/worker/src/agents/general-agent/mcp/config";
import { loadPiMcp } from "../../apps/worker/src/agents/general-agent/mcp/pi-mcp";
import type { McpRuntime } from "../../apps/worker/src/agents/general-agent/mcp/runtime";
import { startFakeHttpMcp, type FakeHttpServer } from "../../apps/worker/src/agents/general-agent/mcp/testing/fake-http-server";
import { ToolListCache } from "../../apps/worker/src/agents/general-agent/mcp/tool-list-cache";
import { createFauxModel, openRoleHarness, startHoldingProxy, waitFor, type HoldingProxy, type RoleHarness } from "./harness";

/** O MCP externo de ponta a ponta: o agente com papel no worker, um servidor MCP falso e o `agents.db`, com o provedor roteirizado. */
let harness: RoleHarness | undefined;
let fake: FakeHttpServer | undefined;
let proxy: HoldingProxy | undefined;
afterEach(async () => {
  await proxy?.close();
  await harness?.close();
  await fake?.close();
  harness = fake = proxy = undefined;
});

/** O ambiente: so o servidor `ext` (ou os que o teste diz) vale para o researcher, qualquer que seja o catalogo de papeis. */
async function runtime(servers: Record<string, unknown>, only: string[]): Promise<McpRuntime> {
  const specs = parseMcpConfig({ mcpServers: servers }, (await loadPiMcp()).validateMcpServerConfig);
  return { specs, cache: new ToolListCache(), connectTimeoutMs: 2000, serversFor: () => only };
}

describe("a retomada depois de uma queda, com as tools do MCP externo (P8)", () => {
  async function crashAfter(tool: string) {
    const executed: string[] = [];
    fake = await startFakeHttpMcp([
      {
        name: "lookup",
        annotations: { readOnlyHint: true },
        call: () => {
          executed.push("lookup");
          return { content: [{ type: "text", text: "achou" }] };
        },
      },
      {
        name: "send",
        call: () => {
          executed.push("send");
          return { content: [{ type: "text", text: "enviado" }] };
        },
      },
    ]);
    // O worker A chama a tool, o servidor age e a resposta nunca volta (o processo caiu); o B assume.
    proxy = await startHoldingProxy(fake.url, tool.replace("mcp__ext__", ""));
    harness = await openRoleHarness();
    const model = await createFauxModel();
    const { faux, ai } = model;
    const options = harness.options(model, { yes: { web: 0.99 }, environment: { mcp: await runtime({ ext: { url: proxy.url } }, ["ext"]) } });
    faux.setResponses([ai.fauxAssistantMessage([ai.fauxToolCall(tool, { text: "x" }, { id: "call-1" })], { stopReason: "toolUse" })]);
    const id = await harness.enqueue({ userId: "u1" });

    const workerA = harness.worker(options);
    await workerA.tick();
    await waitFor(() => (proxy?.held() ?? 0) === 1);

    await harness.expireLease();
    let seenAfterResume = "";
    faux.setResponses([
      ((context: { messages: { role: string; isError?: boolean; content: { text?: string }[] }[] }) => {
        const result = context.messages.find((message) => message.role === "toolResult");
        seenAfterResume = `${result?.isError}:${result?.content[0]?.text}`;
        return ai.fauxAssistantMessage("pronto");
      }) as never,
    ]);
    const workerB = harness.worker(options);
    await workerB.tick();
    await workerB.idle();
    const done = await harness.store.runs.get(id);
    proxy.release();
    await workerA.idle();
    return { executed, done, seenAfterResume: () => seenAfterResume, id };
  }

  it("uma tool sem readOnlyHint que ja foi chamada nao roda de novo: o modelo recebe o aviso como erro da ferramenta", async () => {
    const { executed, done, seenAfterResume, id } = await crashAfter("mcp__ext__send");

    expect(done).toMatchObject({ status: "succeeded", result: { text: "pronto" } });
    expect(await harness?.store.jobs.forRun(id)).toMatchObject({ attempts: 1, interruptions: 1 });
    expect(executed).toEqual(["send"]);
    expect(seenAfterResume()).toMatch(/^true:The call to mcp__ext__send was interrupted by a restart and is not replayed/);
    expect(seenAfterResume()).toContain("Do not call it again before checking");
  });

  it("uma tool que se declara so de leitura roda de novo, como antes", async () => {
    const { executed, done, seenAfterResume } = await crashAfter("mcp__ext__lookup");

    expect(done).toMatchObject({ status: "succeeded", result: { text: "pronto" } });
    expect(executed).toEqual(["lookup", "lookup"]);
    expect(seenAfterResume()).toBe(`false:${frameContent("ferramenta mcp__ext__lookup", "achou")}`);
  });
});

describe("a capability mcp no worker", () => {
  it("o agente chama a tool do servidor MCP, e o log da execucao ganha mcp.connected e capability.unavailable", async () => {
    fake = await startFakeHttpMcp([{ name: "echo", call: (args) => ({ content: [{ type: "text", text: `eco: ${String(args.text)}` }] }) }]);
    harness = await openRoleHarness();
    const model = await createFauxModel();
    const { faux, ai } = model;
    const mcp = await runtime(
      { ok: { url: fake.url }, exa: { url: "https://mcp.exa.example/mcp", vaultKey: "exa", headers: { "x-api-key": "${VAULT_KEY}" } } },
      ["ok", "exa"],
    );
    faux.setResponses([
      ai.fauxAssistantMessage([ai.fauxToolCall("mcp__ok__echo", { text: "oi" }, { id: "call-1" })], { stopReason: "toolUse" }),
      ai.fauxAssistantMessage("Feito."),
    ]);
    const id = await harness.enqueue({ userId: "u1", text: "chame o eco" });

    const run = await harness.settle(id, harness.options(model, { yes: { web: 0.99 }, environment: { mcp } }));

    expect(run).toMatchObject({ status: "succeeded", result: { text: "Feito." } });
    const events = await harness.store.log.read(id, { afterSeq: 0, limit: 1000 });
    const connected = events.find((event) => event.type === "mcp.connected");
    const unavailable = events.find((event) => event.type === "capability.unavailable" && (event.payload as { name: string }).name === "mcp:exa");
    expect(connected?.payload).toEqual({ server: "ok", tools: 1 });
    expect(unavailable?.payload).toEqual({ name: "mcp:exa", reason: "not_connected" });
    expect(parseAgentRunUpdateData("mcp.connected", connected?.payload)?.success).toBe(true);
    expect(parseAgentRunUpdateData("capability.unavailable", unavailable?.payload)?.success).toBe(true);
    const toolResult = events.find((event) => event.type === "message" && JSON.stringify(event.payload).includes("eco: oi"));
    expect(toolResult).toBeDefined();
  });
});
