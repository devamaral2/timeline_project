import { createServer, request, type Server } from "node:http";
import { type AddressInfo, connect, createServer as createNetServer, type Socket } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type FilterProxy, publicDestinations, startFilterProxy } from "./filter-proxy";

/**
 * O proxy que filtra por onde o navegador sai: nada de interno, de loopback, link-local ou de metadados, nem pelo nome. A internet e
 * de mentira: `*.test` resolve para um endereco publico, e o `dial` entrega essa conexao ao servidor local.
 */

const PUBLIC = "93.184.216.34";
const DNS: Record<string, string[]> = { "pagina.test": [PUBLIC], "interno.test": ["10.0.0.7"], "misturado.test": [PUBLIC, "127.0.0.1"], "meu.test": ["2606:2800:220:1::5"] };
const lookup = async (host: string) => DNS[host] ?? [];

let server: Server;
let port: number;
const seen: { url: string; host: string | undefined; headers: Record<string, unknown> }[] = [];
const refused: string[] = [];
const proxies: FilterProxy[] = [];

async function start(options: Parameters<typeof startFilterProxy>[0] = {}): Promise<FilterProxy> {
  const proxy = await startFilterProxy({
    policy: publicDestinations({ lookup }),
    dial: (address, target) => connect({ host: address === PUBLIC ? "127.0.0.1" : address, port: target }),
    onRefused: ({ host }) => refused.push(host),
    ...options,
  });
  proxies.push(proxy);
  return proxy;
}

beforeEach(async () => {
  seen.length = 0;
  refused.length = 0;
  server = createServer((incoming, response) => {
    seen.push({ url: incoming.url ?? "", host: incoming.headers.host, headers: incoming.headers });
    response.writeHead(200, { "content-type": "text/plain", "x-do-destino": "1" }).end("ola do destino");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

afterEach(async () => {
  for (const proxy of proxies.splice(0)) await proxy.close();
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

/** Um pedido `http` como o navegador o manda a um proxy: a URL inteira na linha do pedido. */
function through(proxy: FilterProxy, url: string, headers: Record<string, string> = {}): Promise<{ status: number; body: string; headers: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const sent = request({ host: "127.0.0.1", port: proxy.port, path: url, headers, agent: false }, (response) => {
      let body = "";
      response.on("data", (chunk) => (body += chunk));
      response.on("end", () => resolve({ status: response.statusCode ?? 0, body, headers: response.headers }));
    });
    sent.on("error", reject);
    sent.end();
  });
}

/** `CONNECT` cru: a linha de status que o proxy devolve e o tunel, se abrir. */
function tunnel(proxy: FilterProxy, authority: string): Promise<{ status: string; socket: Socket }> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: "127.0.0.1", port: proxy.port });
    socket.on("error", reject);
    socket.once("data", (data) => resolve({ status: data.toString().split("\r\n")[0] as string, socket }));
    socket.on("connect", () => socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`));
  });
}

describe("o proxy que filtra", () => {
  it("leva o pedido de um host publico, pelo endereco que conferiu, sem os cabecalhos do proxy", async () => {
    const proxy = await start();

    const answer = await through(proxy, `http://pagina.test:${port}/a?b=1`, { "proxy-connection": "keep-alive", "x-meu": "1" });

    expect(answer).toMatchObject({ status: 200, body: "ola do destino" });
    expect(answer.headers["x-do-destino"]).toBe("1");
    expect(seen).toEqual([expect.objectContaining({ url: "/a?b=1", host: `pagina.test:${port}` })]);
    expect(seen[0]?.headers).not.toHaveProperty("proxy-connection");
    expect(seen[0]?.headers["x-meu"]).toBe("1");
  });

  it.each(["127.0.0.1", "127.1", "2130706433", "[::1]", "[::ffff:127.0.0.1]", "[::127.0.0.1]", "0.0.0.0", "localhost", "app.localhost", "169.254.169.254", "10.0.0.7", "192.168.1.1", "[fd00:ec2::254]", "[fe80::1]", "interno.test", "misturado.test", "metadata.google.internal"])(
    "recusa %s, no pedido e no tunel",
    async (host) => {
      const proxy = await start();

      const answer = await through(proxy, `http://${host}:${port}/`);
      const { status, socket } = await tunnel(proxy, `${host}:${port}`);
      socket.destroy();

      expect(answer.status).toBe(403);
      expect(status).toBe("HTTP/1.1 403 Forbidden");
      expect(seen).toEqual([]);
      expect(refused).toHaveLength(2);
    },
  );

  it("abre o tunel para um host publico e passa os bytes nos dois sentidos", async () => {
    const proxy = await start();

    const { status, socket } = await tunnel(proxy, `pagina.test:${port}`);
    const reply = new Promise<string>((resolve) => socket.once("data", (data) => resolve(data.toString())));
    socket.write("GET /pelo-tunel HTTP/1.1\r\nHost: pagina.test\r\nConnection: close\r\n\r\n");

    expect(status).toBe("HTTP/1.1 200 Connection Established");
    expect(await reply).toContain("HTTP/1.1 200 OK");
    expect(seen.map((entry) => entry.url)).toEqual(["/pelo-tunel"]);
    socket.destroy();
  });

  it("recusa um endereco da propria maquina, mesmo sendo publico", async () => {
    const proxy = await start({
      policy: publicDestinations({
        lookup,
        interfaces: () => ({ eth0: [{ address: "2606:2800:220:1::1", netmask: "ffff:ffff:ffff:ffff::", family: "IPv6", mac: "00:00:00:00:00:00", internal: false, cidr: "2606:2800:220:1::1/64", scopeid: 0 }], eth1: [{ address: PUBLIC, netmask: "255.255.255.0", family: "IPv4", mac: "00:00:00:00:00:00", internal: false, cidr: `${PUBLIC}/24` }] }),
      }),
    });

    // O endereco proprio, e um vizinho da rede local em IPv6 (que e publico, mas esta na rede de casa).
    expect((await through(proxy, `http://pagina.test:${port}/`)).status).toBe(403);
    expect((await through(proxy, `http://meu.test:${port}/`)).status).toBe(403);
    expect(seen).toEqual([]);
  });

  it("um pedido sem a URL inteira nao e de proxy: 400", async () => {
    const proxy = await start();

    expect((await through(proxy, "/etc")).status).toBe(400);
  });

  it("tenta o endereco seguinte quando o primeiro nao atende, e diz 502 quando nenhum atende", async () => {
    const spare = createNetServer();
    await new Promise<void>((resolve) => spare.listen(0, "127.0.0.1", resolve));
    const closed = (spare.address() as AddressInfo).port;
    await new Promise<void>((resolve) => spare.close(() => resolve()));
    const proxy = await start({
      policy: async () => ["192.0.2.1", PUBLIC],
      dial: (address, target) => connect({ host: "127.0.0.1", port: address === PUBLIC ? target : closed }),
    });

    expect((await through(proxy, `http://pagina.test:${port}/`)).status).toBe(200);
    expect((await through(proxy, `http://pagina.test:${closed}/`)).status).toBe(502);
  });

  it("o fechamento derruba os tuneis abertos", async () => {
    const proxy = await start();
    const { socket } = await tunnel(proxy, `pagina.test:${port}`);
    const ended = new Promise<void>((resolve) => socket.once("close", () => resolve()));

    await proxies.splice(0)[0]?.close();

    await ended;
  });
});
