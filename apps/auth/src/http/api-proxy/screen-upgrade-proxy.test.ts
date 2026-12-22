import { createServer, request as httpRequest, type Server } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { COMPUTER_SCREEN_PATH, SCREEN_TICKET_PROTOCOL_PREFIX } from "@repo/contracts/computer-screen";
import { afterEach, describe, expect, it } from "vitest";
import { ScreenUpgradeProxy } from "./screen-upgrade-proxy";

/** O WebSocket da tela segue a regra do caminho do gateway: o que o `URL` normalizaria nao vira o endereco da tela. */
describe("ScreenUpgradeProxy: o caminho do upgrade", () => {
  let server: Server | undefined;
  let proxy: ScreenUpgradeProxy | undefined;
  const sockets = new Set<Socket>();
  const consumed: string[] = [];

  afterEach(async () => {
    if (server) proxy?.detach(server);
    for (const socket of sockets) socket.destroy();
    sockets.clear();
    consumed.length = 0;
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    server = undefined;
  });

  async function upgrade(path: string): Promise<boolean> {
    server = createServer();
    server.on("connection", (socket) => sockets.add(socket));
    proxy = new ScreenUpgradeProxy({
      apiServiceUrl: "http://127.0.0.1:9",
      tickets: { consume: (ticket) => { consumed.push(ticket); return undefined; } },
      authorize: async () => {},
      credential: async () => "credencial",
      badges: { sign: async () => "cracha" },
    });
    proxy.attach(server);
    await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    return new Promise<boolean>((resolve) => {
      const request = httpRequest({
        hostname: "127.0.0.1",
        port,
        path,
        headers: { connection: "Upgrade", upgrade: "websocket", "sec-websocket-protocol": `${SCREEN_TICKET_PROTOCOL_PREFIX}bilhete` },
      });
      request.once("upgrade", (_response, socket) => { socket.destroy(); resolve(true); });
      request.once("error", () => resolve(false));
      request.end();
    });
  }

  it("o caminho da tela chega a conferir o bilhete", async () => {
    await upgrade(COMPUTER_SCREEN_PATH);
    expect(consumed).toEqual(["bilhete"]);
  });

  it.each(["/api/computer/%2e%2e/computer/screen", "/api/ai/../computer/screen", "/api/computer/screen%2f..%2fscreen"])(
    "recusa %s sem nem conferir o bilhete",
    async (path) => {
      expect(await upgrade(path)).toBe(false);
      expect(consumed).toEqual([]);
    },
  );
});
