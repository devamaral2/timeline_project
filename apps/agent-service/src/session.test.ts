import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { RawClient, type RunningService, startOf, startTestService, text, tool } from "./testing";

let running: RunningService;
beforeEach(async () => {
  running = await startTestService({ persistedTimeoutMs: 300 });
});
afterEach(() => running.close());


async function waitFor(condition: () => boolean, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("waitFor: timed out");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** Uma ferramenta que conta quantas vezes rodou, e uma execucao que a chama uma vez. */
function scriptedToolRun() {
  const { faux, ai } = running.faux;
  const runs: string[] = [];
  running.capabilities.push({
    name: "teste",
    tools: [
      tool("lookup", async (id) => {
        runs.push(id);
        return text(`achei (${id})`);
      }),
    ],
  });
  faux.setResponses([
    ai.fauxAssistantMessage([ai.fauxToolCall("lookup", { text: "reuniao" }, { id: "call-1" })], { stopReason: "toolUse" }),
    ai.fauxAssistantMessage("Reuniao encontrada."),
  ]);
  return runs;
}

describe("a regra do persisted", () => {
  it("a primeira ferramenta da mensagem do assistente so roda depois do persisted do seq dela", async () => {
    const runs = scriptedToolRun();
    const client = await RawClient.connect(running.url);

    client.send(startOf({ capabilities: ["teste"] }));
    const assistant = await client.untilAssistant();
    // A mensagem do assistente chegou ao worker, que ainda nao a gravou: a ferramenta espera.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(runs).toEqual([]);

    client.send({ type: "persisted", seq: assistant.seq });
    await waitFor(() => runs.length === 1);
    expect(runs).toEqual(["call-1"]);
    client.send({ type: "persisted", seq: assistant.seq + 1 });
    client.send({ type: "persisted", seq: assistant.seq + 2 });
    expect(await client.untilEnd()).toMatchObject({ reason: "done" });
  });

  it("as mensagens chegam numeradas pela posicao na transcricao, a partir do que o start trouxe", async () => {
    running.faux.faux.setResponses([running.faux.ai.fauxAssistantMessage("ola")]);
    const client = await RawClient.connect(running.url);

    client.send(startOf({ instructions: "Seja breve." }));
    await client.untilEnd();

    const seqs = client.of("message").map((message) => message.seq);
    expect(seqs).toEqual(seqs.map((_, index) => index));
    expect(client.of("message").map((message) => (message.message as { role: string }).role)).toEqual(["system", "user", "assistant"]);
  });

  it("sem o persisted em 30 s (aqui 300 ms) a execucao termina com end error e a ferramenta nunca roda", async () => {
    const runs = scriptedToolRun();
    const client = await RawClient.connect(running.url);

    client.send(startOf({ capabilities: ["teste"] }));
    const end = await client.untilEnd();

    expect(end).toMatchObject({ reason: "error", retryable: true });
    expect((end as { message?: string }).message).toMatch(/did not confirm that message \d+ was persisted within 300 ms/);
    expect(runs).toEqual([]);
  });

  it("uma resposta do modelo com erro nao vira mensagem: o servico manda message.discarded e end error", async () => {
    running.faux.faux.setResponses([running.faux.ai.fauxAssistantMessage("", { stopReason: "error", errorMessage: "provedor fora" })]);
    const client = await RawClient.connect(running.url);

    client.send(startOf());
    const end = await client.untilEnd();

    expect(end).toMatchObject({ reason: "error", message: "provedor fora", retryable: true });
    expect(client.of("update").map((message) => message.update)).toContainEqual({
      type: "message.discarded",
      stopReason: "error",
      error: "provedor fora",
    });
    expect(client.of("message").map((message) => (message.message as { role: string }).role)).not.toContain("assistant");
  });
});

describe("cancelamento e queda", () => {
  it("o cancel aborta a ferramenta em andamento e a execucao termina com end cancelled", async () => {
    const { faux, ai } = running.faux;
    let toolSignal: AbortSignal | undefined;
    let started = false;
    running.capabilities.push({
      name: "teste",
      tools: [
        tool("waits", async (_id, _params, signal) => {
          toolSignal = signal;
          started = true;
          await new Promise<void>((resolve) => signal?.addEventListener("abort", () => resolve(), { once: true }));
          return text("interrompida");
        }),
      ],
    });
    faux.setResponses([ai.fauxAssistantMessage([ai.fauxToolCall("waits", { text: "x" }, { id: "call-1" })], { stopReason: "toolUse" })]);
    const client = await RawClient.connect(running.url);
    client.send(startOf({ capabilities: ["teste"] }));
    const assistant = await client.untilAssistant();
    client.send({ type: "persisted", seq: assistant.seq });
    await waitFor(() => started);

    client.send({ type: "cancel", reason: "lease_lost" });

    expect(await client.untilEnd()).toMatchObject({ reason: "cancelled" });
    expect(toolSignal?.aborted).toBe(true);
  });

  it("o socket que fecha sem end aborta a ferramenta: o servico nao guarda a execucao", async () => {
    const { faux, ai } = running.faux;
    let toolSignal: AbortSignal | undefined;
    let started = false;
    running.capabilities.push({
      name: "teste",
      tools: [
        tool("waits", async (_id, _params, signal) => {
          toolSignal = signal;
          started = true;
          await new Promise<void>((resolve) => signal?.addEventListener("abort", () => resolve(), { once: true }));
          return text("interrompida");
        }),
      ],
    });
    faux.setResponses([ai.fauxAssistantMessage([ai.fauxToolCall("waits", { text: "x" }, { id: "call-1" })], { stopReason: "toolUse" })]);
    const client = await RawClient.connect(running.url);
    client.send(startOf({ capabilities: ["teste"] }));
    const assistant = await client.untilAssistant();
    client.send({ type: "persisted", seq: assistant.seq });
    await waitFor(() => started);

    client.socket.terminate();

    await waitFor(() => toolSignal?.aborted === true);
  });
});

describe("as capabilities do servico", () => {
  it("um nome que o servico nao tem encerra a execucao com erro, sem nova tentativa", async () => {
    const client = await RawClient.connect(running.url);

    client.send(startOf({ capabilities: ["domain"] }));

    expect(await client.untilEnd()).toMatchObject({ reason: "error", retryable: false });
  });

  describe("a capability app (o MCP do app, ADR 0053)", () => {
    it("sem MCP configurado no servico, o nome e desconhecido e nao ha nova tentativa", async () => {
      const client = await RawClient.connect(running.url);

      client.send(startOf({ capabilities: ["app"], mcpToken: "t" }));

      expect(await client.untilEnd()).toMatchObject({ reason: "error", retryable: false, message: expect.stringContaining('"app"') });
    });

    it("sem o token da execucao no start, encerra com erro sem nova tentativa: o MCP nao sabe de quem agir", async () => {
      const configured = await startTestService({ appMcpUrl: "http://127.0.0.1:9/mcp" });
      const client = await RawClient.connect(configured.url);

      client.send(startOf({ capabilities: ["app"] }));

      expect(await client.untilEnd()).toMatchObject({ reason: "error", retryable: false, message: expect.stringContaining("mcpToken") });
      await configured.close();
    });

    it("com o MCP fora do ar, encerra com erro que o worker repete, sem rodar o modelo", async () => {
      const configured = await startTestService({ appMcpUrl: "http://127.0.0.1:9/mcp" });
      const client = await RawClient.connect(configured.url);

      client.send(startOf({ capabilities: ["app"], mcpToken: "t" }));

      expect(await client.untilEnd()).toMatchObject({ reason: "error", retryable: true, message: expect.stringContaining("MCP") });
      expect(configured.faux.faux.state.callCount).toBe(0);
      await configured.close();
    });
  });

  it("o ask_user manda awaiting_user com a pergunta, o resultado da ferramenta e o end done", async () => {
    const { faux, ai } = running.faux;
    faux.setResponses([
      ai.fauxAssistantMessage([ai.fauxToolCall("ask_user", { question: "Em qual projeto?" }, { id: "ask-1" })], { stopReason: "toolUse" }),
    ]);
    const client = await RawClient.connect(running.url);

    client.send(startOf({ capabilities: ["ask-user"] }));
    const assistant = await client.untilAssistant();
    client.send({ type: "persisted", seq: assistant.seq });
    const end = await client.untilEnd();

    expect(client.of("awaiting_user")).toEqual([{ type: "awaiting_user", question: "Em qual projeto?", toolCallId: "ask-1" }]);
    expect(client.received.findIndex((message) => message.type === "awaiting_user")).toBeLessThan(
      client.received.findIndex((message) => message.type === "message" && (message.message as { role: string }).role === "toolResult"),
    );
    expect(end).toMatchObject({ reason: "done" });
    // O laco parou depois do lote: o modelo nao foi chamado de novo.
    expect(faux.state.callCount).toBe(1);
  });

  it("o web-access e o sub-agent (que so existe com ele) estao entre as ferramentas do modelo", async () => {
    const { faux, ai } = running.faux;
    let seen: string[] = [];
    faux.setResponses([
      (context: { messages: { role: string; toolsAdded?: { name: string }[] }[] }) => {
        seen = context.messages.flatMap((message) => message.toolsAdded ?? []).map((added) => added.name).sort();
        return ai.fauxAssistantMessage("ok");
      },
    ] as never);
    const client = await RawClient.connect(running.url);

    client.send(startOf({ capabilities: ["web-access", "sub-agent", "ask-user"] }));
    await client.untilEnd();

    expect(seen).toEqual(["ask_user", "run_sub_agent", "web_read"]);
  });
});
