import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { closeBrowser } from "./computer";

let server: Server | undefined;
afterEach(() => {
  server?.closeAllConnections();
  server?.close();
  server = undefined;
});

/** Poe o servidor no ar no loopback, para o `afterEach` derrubar, e da o endereco dele. */
async function listen(created: Server): Promise<string> {
  server = created;
  await new Promise<void>((resolve) => created.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(created.address() as AddressInfo).port}`;
}

/** Um CDP de mentira que, recebido o `Browser.close`, derruba a conexao sem o quadro de fechamento do WebSocket. */
async function browserThatDropsTheConnection(): Promise<{ endpoint: string; received: () => boolean }> {
  let received = false;
  const fake = createServer((request, response) => {
    response.end(JSON.stringify({ webSocketDebuggerUrl: `ws://${request.headers.host}/devtools/browser/x` }));
  });
  fake.on("upgrade", (request, socket) => {
    const accept = createHash("sha1").update(`${request.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    socket.once("data", () => {
      received = true;
      socket.destroy();
    });
  });
  return { endpoint: await listen(fake), received: () => received };
}

describe("o fechamento do navegador pelo CDP", () => {
  it("a conexao que cai depois do `Browser.close` nao e uma falha: quem chama espera o processo sair, sem matar", async () => {
    const browser = await browserThatDropsTheConnection();
    await expect(closeBrowser(browser.endpoint)).resolves.toBeUndefined();
    expect(browser.received()).toBe(true);
  });

  it("sem conseguir abrir a conexao, falha", async () => {
    const endpoint = await listen(createServer((_request, response) => response.end(JSON.stringify({ webSocketDebuggerUrl: "ws://127.0.0.1:1/x" }))));
    await expect(closeBrowser(endpoint)).rejects.toThrow(/nao respondeu/);
  });
});
