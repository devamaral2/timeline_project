import { createServer, request as httpRequest, type Server } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { ApiUpgradeProxy } from "./api-upgrade-proxy";

/** O que o upgrade do chat encaminha a API: so o caminho do chat, nunca um que o cliente escreveu com ponto ou separador. */
describe("ApiUpgradeProxy: o caminho do upgrade", () => {
  const servers: Server[] = [];
  const sockets = new Set<Socket>();
  afterEach(async () => {
    // O socket que virou WebSocket sai da conta do servidor: fecha-se pela lista propria.
    for (const socket of sockets) socket.destroy();
    sockets.clear();
    await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
  });

  async function listen(server: Server): Promise<number> {
    servers.push(server);
    server.on("connection", (socket) => sockets.add(socket));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return (server.address() as AddressInfo).port;
  }

  async function upgrade(path: string): Promise<{ opened: boolean; upstreamPaths: string[] }> {
    const upstreamPaths: string[] = [];
    const api = createServer();
    api.on("upgrade", (request, socket) => {
      upstreamPaths.push(request.url ?? "");
      socket.write("HTTP/1.1 101 Switching Protocols\r\nconnection: Upgrade\r\nupgrade: websocket\r\n\r\n");
    });
    const apiPort = await listen(api);
    const gateway = createServer();
    new ApiUpgradeProxy(`http://127.0.0.1:${apiPort}`, { warn: () => {} }).attach(gateway);
    const gatewayPort = await listen(gateway);

    const opened = await new Promise<boolean>((resolve) => {
      const request = httpRequest({ hostname: "127.0.0.1", port: gatewayPort, path, headers: { connection: "Upgrade", upgrade: "websocket" } });
      request.once("upgrade", (_response, socket) => { socket.destroy(); resolve(true); });
      request.once("error", () => resolve(false));
      request.once("response", () => resolve(false));
      request.end();
    });
    return { opened, upstreamPaths };
  }

  it("encaminha o chat como veio, com a query", async () => {
    expect(await upgrade("/api/ai/chat?after=1")).toEqual({ opened: true, upstreamPaths: ["/api/ai/chat?after=1"] });
  });

  it.each(["/api/ai/%2e%2e/ai/chat", "/api/ai/../ai/chat", "/api/ai/chat/..%2f..%2fchat", "/api/tasks/%2e%2e/ai/chat"])(
    "recusa %s sem abrir conexao com a API",
    async (path) => {
      expect(await upgrade(path)).toEqual({ opened: false, upstreamPaths: [] });
    },
  );
});
