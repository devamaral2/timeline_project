import { parseAgentRunUpdateData } from "@repo/contracts/agent-runs";
import { afterEach, describe, expect, it } from "vitest";
import { parseMcpConfig } from "../../apps/agent-service/src/mcp/config";
import { loadPiMcp } from "../../apps/agent-service/src/mcp/pi-mcp";
import { ToolListCache } from "../../apps/agent-service/src/mcp/tool-list-cache";
import { startFakeHttpMcp, type FakeHttpServer } from "../../apps/agent-service/src/mcp/testing/fake-http-server";
import { chaosSocket, type Harness, openHarness, runUntilSettled } from "./harness";

/** O MCP externo de ponta a ponta: o worker (`RemoteAgentRunner`), o servico e um servidor MCP falso, sobre o `agents.db`. */
let harness: Harness | undefined;
let fake: FakeHttpServer | undefined;
afterEach(async () => {
  await harness?.close();
  await fake?.close();
  harness = fake = undefined;
});

/** Derruba a conexao quando o servico manda o resultado de uma ferramenta: o worker nunca o grava, e a retomada o acha sem resposta. */
const dropAtToolResult = () => {
  let fallen = false;
  return chaosSocket({
    dropIncoming: (message) => {
      fallen ||= message.type === "message" && (message.message as { role: string }).role === "toolResult";
      return fallen;
    },
  });
};

describe("a retomada depois de uma queda, com as tools do MCP externo (P8)", () => {
  async function crashAfter(tool: string) {
    const executed: string[] = [];
    fake = await startFakeHttpMcp([
      { name: "lookup", annotations: { readOnlyHint: true }, call: () => (executed.push("lookup"), { content: [{ type: "text", text: "achou" }] }) },
      { name: "send", call: () => (executed.push("send"), { content: [{ type: "text", text: "enviado" }] }) },
    ]);
    const specs = parseMcpConfig({ mcpServers: { ext: { url: fake.url } } }, (await loadPiMcp()).validateMcpServerConfig);
    harness = await openHarness({ mcp: { specs, env: {}, cache: new ToolListCache(), connectTimeoutMs: 2000 } });
    const { run } = await harness.store.enqueueRun({ userId: "u1", kind: "agent", payload: { prompt: "oi" } });
    const { faux, ai } = harness.service.faux;
    let seenAfterResume = "";
    faux.setResponses([
      ai.fauxAssistantMessage([ai.fauxToolCall(tool, { text: "x" }, { id: "call-1" })], { stopReason: "toolUse" }),
      ai.fauxAssistantMessage("fala que o worker nao recebeu"),
      ((context: { messages: { role: string; isError?: boolean; content: { text?: string }[] }[] }) => {
        const result = context.messages.find((message) => message.role === "toolResult");
        seenAfterResume = `${result?.isError}:${result?.content[0]?.text}`;
        return ai.fauxAssistantMessage("pronto");
      }) as never,
    ]);
    const handler = harness.handler({ socket: (attempt) => (attempt === 1 ? dropAtToolResult() : undefined), setup: { capabilities: ["mcp"] } });
    const done = await runUntilSettled(harness.store, handler, run.id);
    return { executed, done, seenAfterResume: () => seenAfterResume };
  }

  it("uma tool sem readOnlyHint que ja foi chamada nao roda de novo: o modelo recebe o aviso como erro da ferramenta", async () => {
    const { executed, done, seenAfterResume } = await crashAfter("mcp__ext__send");

    expect(done).toMatchObject({ status: "succeeded", result: { resumed: true } });
    expect(executed).toEqual(["send"]);
    expect(seenAfterResume()).toMatch(/^true:The call to mcp__ext__send was interrupted by a restart and is not replayed/);
    expect(seenAfterResume()).toContain("Do not call it again before checking");
  });

  it("uma tool que se declara so de leitura roda de novo, como antes", async () => {
    const { executed, done, seenAfterResume } = await crashAfter("mcp__ext__lookup");

    expect(done).toMatchObject({ status: "succeeded", result: { resumed: true } });
    expect(executed).toEqual(["lookup", "lookup"]);
    expect(seenAfterResume()).toBe("false:achou");
  });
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
