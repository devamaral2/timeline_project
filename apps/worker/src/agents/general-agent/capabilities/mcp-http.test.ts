import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { callMcpTool, idempotencyKeyOf, isFetchOverrun, isNetworkError } from "./mcp-http";

let server: Server | undefined;
afterEach(async () => {
  const closing = server;
  server = undefined;
  if (closing) await new Promise<void>((done) => { closing.closeAllConnections(); closing.close(() => done()); });
});

const bodyOf = async (request: IncomingMessage): Promise<{ id?: number; method?: string }> => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as { id?: number; method?: string };
};

/** Um servidor MCP de mentira: responde ao `initialize` e, na `tools/call`, abre um fluxo SSE e derruba a conexao no meio. */
async function startCuttingServer(): Promise<{ url: string; headers: () => IncomingMessage["headers"][] }> {
  const seen: IncomingMessage["headers"][] = [];
  server = createServer(async (request, response) => {
    if (request.method !== "POST") return void response.writeHead(405).end();
    const message = await bodyOf(request);
    seen.push(request.headers);
    if (message.method === "initialize") {
      response.writeHead(200, { "content-type": "application/json" }).end(
        JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake", version: "0" } } }),
      );
    } else if (message.method === "tools/call") {
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write(": comeco do fluxo\n\n");
      setTimeout(() => request.socket.destroy(), 50);
    } else response.writeHead(202).end();
  });
  const listening = server;
  await new Promise<void>((done) => listening.listen(0, "127.0.0.1", done));
  return { url: `http://127.0.0.1:${(listening.address() as AddressInfo).port}/mcp`, headers: () => seen };
}

describe("callMcpTool", () => {
  it("o fluxo da resposta que cai no meio (aviso so pelo onerror do transporte) rejeita a chamada na hora, sem esperar o prazo", async () => {
    const fake = await startCuttingServer();

    const started = Date.now();
    const outcome = await callMcpTool({ url: fake.url, token: "t" }, { name: "bash", arguments: {}, key: "run-1:c1", timeoutMs: 20_000 }).then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(Date.now() - started).toBeLessThan(10_000);
    expect(isNetworkError(outcome) || isFetchOverrun(outcome)).toBe(true);
    const call = fake.headers().at(-1);
    expect(call?.authorization).toBe("Bearer t");
    expect(call?.["idempotency-key"]).toBe("run-1:c1");
  });
});

describe("idempotencyKeyOf", () => {
  it("e <runId>:<toolCallId> e, com o id fora do formato, usa o hash dele", () => {
    expect(idempotencyKeyOf("run-1", "call_1")).toBe("run-1:call_1");
    expect(idempotencyKeyOf("run-1", "call 1|x")).toMatch(/^run-1:[0-9a-f]{64}$/);
  });
});
