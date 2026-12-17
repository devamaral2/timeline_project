import { parseAgentRunUpdateData } from "@repo/contracts/agent-runs";
import { afterEach, describe, expect, it } from "vitest";
import { parseMcpConfig } from "../../apps/agent-service/src/mcp/config";
import { loadPiMcp } from "../../apps/agent-service/src/mcp/pi-mcp";
import { ToolListCache } from "../../apps/agent-service/src/mcp/tool-list-cache";
import { startFakeHttpMcp, type FakeHttpServer } from "../../apps/agent-service/src/mcp/testing/fake-http-server";
import { type Harness, openHarness } from "./harness";

/** O MCP externo de ponta a ponta: o worker (`RemoteAgentRunner`), o servico e um servidor MCP falso, sobre o `agents.db`. */
let harness: Harness | undefined;
let fake: FakeHttpServer | undefined;
afterEach(async () => {
  await harness?.close();
  await fake?.close();
  harness = fake = undefined;
});

describe("a capability mcp pelo servico", () => {
  it("o agente chama a tool do servidor MCP, e o log da execucao ganha mcp.connected e capability.unavailable", async () => {
    fake = await startFakeHttpMcp([{ name: "echo", call: (args) => ({ content: [{ type: "text", text: `eco: ${String(args.text)}` }] }) }]);
    const specs = parseMcpConfig(
      {
        mcpServers: {
          ok: { url: fake.url },
          exa: { url: "https://mcp.exa.example/mcp", headers: { "x-api-key": "${EXA_API_KEY}" } },
        },
      },
      (await loadPiMcp()).validateMcpServerConfig,
    );
    harness = await openHarness({ mcp: { specs, env: {}, cache: new ToolListCache(), connectTimeoutMs: 2000 } });
    const { run, fence } = await harness.startRun();
    const { faux, ai } = harness.service.faux;
    faux.setResponses([
      ai.fauxAssistantMessage([ai.fauxToolCall("mcp__ok__echo", { text: "oi" }, { id: "call-1" })], { stopReason: "toolUse" }),
      ai.fauxAssistantMessage("Feito."),
    ]);

    const result = await harness.remote({ runId: run.id, fence, prompt: "chame o eco", capabilities: ["mcp"] });

    expect(result).toMatchObject({ text: "Feito.", turns: 2 });
    const events = await harness.store.log.read(run.id);
    const connected = events.find((event) => event.type === "mcp.connected");
    const unavailable = events.find((event) => event.type === "capability.unavailable");
    expect(connected?.payload).toEqual({ server: "ok", tools: 1 });
    expect(unavailable?.payload).toEqual({ name: "mcp:exa", reason: "missing_env: EXA_API_KEY" });
    expect(parseAgentRunUpdateData("mcp.connected", connected?.payload)?.success).toBe(true);
    expect(parseAgentRunUpdateData("capability.unavailable", unavailable?.payload)?.success).toBe(true);
    const toolResult = events.find((event) => event.type === "message" && JSON.stringify(event.payload).includes("eco: oi"));
    expect(toolResult).toBeDefined();
  });
});
