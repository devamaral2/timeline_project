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

  /** O que acontece com o pedido de upgrade: o servidor o troca, fecha a conexao ou a deixa aberta sem resposta. */
  async function upgrade(path: string, headers: Record<string, string> = {}): Promise<"trocada" | "fechada" | "aberta"> {
    server = createServer();
    server.on("connection", (socket) => sockets.add(socket));
    proxy = new ScreenUpgradeProxy({
      apiServiceUrl: "http://127.0.0.1:9",
      tickets: { consume: (ticket) => { consumed.push(ticket); return undefined; } },
      authorize: async () => {},
      credential: async () => "credencial",
      badges: { sign: async () => "cracha" },
      acceptsHost: (host) => host !== "evil.test",
    });
    proxy.attach(server);
    await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    return new Promise((resolve) => {
      const request = httpRequest({
        hostname: "127.0.0.1",
        port,
        path,
        headers: { connection: "Upgrade", upgrade: "websocket", "sec-websocket-protocol": `${SCREEN_TICKET_PROTOCOL_PREFIX}bilhete`, ...headers },
      });
      const open = setTimeout(() => { request.destroy(); resolve("aberta"); }, 1_000);
      request.once("upgrade", (_response, socket) => { clearTimeout(open); socket.destroy(); resolve("trocada"); });
      request.once("error", () => { clearTimeout(open); resolve("fechada"); });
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
      expect(await upgrade(path)).toBe("fechada");
      expect(consumed).toEqual([]);
    },
  );

  it.each(["/", "/api/computer/screen/outra", "/_next/webpack-hmr", "/mcp"])("fecha a conexao que pede upgrade em %s, que nao existe", async (path) => {
    expect(await upgrade(path)).toBe("fechada");
    expect(consumed).toEqual([]);
  });

  it("fecha o upgrade da tela pedido por um nome que o auth nao atende, sem gastar o bilhete", async () => {
    expect(await upgrade(COMPUTER_SCREEN_PATH, { host: "evil.test" })).toBe("fechada");
    expect(consumed).toEqual([]);
  });
});
