import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { createAgentService } from "./server";
import { RawClient, type RunningService, startOf, startTestService, TOKEN } from "./testing";

let running: RunningService;
beforeEach(async () => {
  running = await startTestService();
});
afterEach(() => running.close());

describe("o servico do agente", () => {
  it("GET /health responde ok sem credencial", async () => {
    const response = await fetch(`${running.url}/health`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });

  it("outra rota HTTP e 404", async () => {
    expect((await fetch(`${running.url}/v1/runs`)).status).toBe(404);
    expect((await fetch(`${running.url}/outra`)).status).toBe(404);
  });

  it("o WebSocket sem Bearer ou com Bearer errado e recusado com 401", async () => {
    await expect(RawClient.connect(running.url, "")).rejects.toThrow("HTTP 401");
    await expect(RawClient.connect(running.url, "x".repeat(32))).rejects.toThrow("HTTP 401");
  });

  it("o WebSocket em outro caminho e recusado com 404, mesmo com o Bearer certo", async () => {
    const socket = new WebSocket(`${running.url.replace(/^http/, "ws")}/outro`, { headers: { authorization: `Bearer ${TOKEN}` } });

    const status = await new Promise<number>((resolve) => socket.once("unexpected-response", (_request, response) => resolve(response.statusCode ?? 0)));

    expect(status).toBe(404);
  });

  it("com o Bearer certo, uma execucao roda e o servico fecha o socket depois do end", async () => {
    running.faux.faux.setResponses([running.faux.ai.fauxAssistantMessage("ola")]);
    const client = await RawClient.connect(running.url);

    client.send(startOf());
    const end = await client.until((message): message is Extract<typeof message, { type: "end" }> => message.type === "end");

    expect(end).toMatchObject({ reason: "done" });
    await new Promise<void>((resolve) => (client.closed ? resolve() : client.socket.once("close", () => resolve())));
    expect(client.closed).toBe(true);
  });

  it("uma mensagem fora do protocolo encerra a execucao com erro sem nova tentativa", async () => {
    const client = await RawClient.connect(running.url);

    client.socket.send("isto nao e JSON");

    expect(await client.until((message): message is Extract<typeof message, { type: "end" }> => message.type === "end")).toMatchObject({
      reason: "error",
      retryable: false,
    });
  });
});

describe("o box", () => {
  it("o servico no container sem WORKSPACE_ROOT configurado nao sobe", async () => {
    expect(() => createAgentService({ token: "t".repeat(32), roleEnvironment: { workspace: true } })).toThrow(/no workspace configured/);
  });
});
