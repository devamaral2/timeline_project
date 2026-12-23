import { lookup as dnsLookup } from "node:dns/promises";
import { createServer, type IncomingMessage, request as httpRequest, type ServerResponse } from "node:http";
import { type AddressInfo, BlockList, connect, isIP, type Socket } from "node:net";
import { networkInterfaces } from "node:os";
import type { Duplex } from "node:stream";
import { createUrlGuard, type DnsLookup, UnsafeUrlError } from "./ssrf-guard";

/**
 * Um proxy HTTP de saida que filtra o destino: `CONNECT` (https e WebSocket) e o pedido `http` comum. Quem o usa (o Chromium do box)
 * nao resolve nomes nem abre conexoes: o proxy resolve uma vez, confere todos os enderecos e conecta no que conferiu, entao um
 * redirecionamento, um recurso de pagina ou um nome que muda de endereco passam pela mesma conferencia. O que sai do proxy e a
 * `DestinationPolicy`: a daqui e "so a internet publica"; um proxy com lista de destinos troca so ela.
 */

export interface Destination {
  host: string;
  port: number;
  /** `CONNECT`: um tunel de bytes, que o proxy nao le. */
  tunnel: boolean;
}

/** Os enderecos, ja conferidos, a que a conexao pode ir; recusa lancando (a mensagem chega a quem pediu). */
export type DestinationPolicy = (destination: Destination) => Promise<readonly string[]>;

const systemLookup: DnsLookup = async (hostname) => (await dnsLookup(hostname, { all: true })).map((entry) => entry.address);

/**
 * Os enderecos da propria maquina, mesmo os publicos (um servico que escuta em todas as interfaces atende por eles), e, em IPv6, as
 * redes das interfaces: a rede de casa costuma ter endereco publico, e o vizinho nao e "a internet".
 */
function localNetworks(interfaces: ReturnType<typeof networkInterfaces>): BlockList {
  const local = new BlockList();
  for (const entry of Object.values(interfaces).flat()) {
    if (!entry) continue;
    const address = entry.address.replace(/%.*$/, "");
    if (entry.family === "IPv4") {
      local.addAddress(address, "ipv4");
      continue;
    }
    const prefix = Number(entry.cidr?.split("/")[1]);
    // Um prefixo curto demais (uma interface de tunel que se diz dona de tudo) recusaria a internet inteira.
    if (prefix >= 48) local.addSubnet(address, prefix, "ipv6");
    else local.addAddress(address, "ipv6");
  }
  return local;
}

/** So a internet publica (o guard de SSRF), sem a propria maquina. */
export function publicDestinations({
  lookup = systemLookup,
  interfaces = networkInterfaces,
}: {
  lookup?: DnsLookup;
  interfaces?: typeof networkInterfaces;
} = {}): DestinationPolicy {
  const guard = createUrlGuard(lookup);
  return async ({ host, port }) => {
    const { addresses } = await guard.resolve(`http://${host.includes(":") ? `[${host}]` : host}:${port}/`);
    const local = localNetworks(interfaces());
    const own = addresses.find((address) => local.check(address, isIP(address) === 6 ? "ipv6" : "ipv4"));
    if (own !== undefined) throw new UnsafeUrlError(`The address ${own} belongs to this machine or its local network`);
    return addresses;
  };
}

export interface FilterProxyOptions {
  /** Padrao: `publicDestinations()`. */
  policy?: DestinationPolicy;
  /** Abre a conexao a um endereco ja conferido; so os testes a trocam. */
  dial?: (address: string, port: number) => Socket;
  /** Padrao: o loopback. */
  host?: string;
  /** Padrao: uma porta livre. */
  port?: number;
  onRefused?: (destination: Destination, reason: string) => void;
}

export interface FilterProxy {
  /** `http://127.0.0.1:<porta>`: o `--proxy-server` de quem o usa. */
  readonly url: string;
  readonly port: number;
  /** Para de atender e derruba as conexoes e os tuneis abertos. */
  close(): Promise<void>;
}

const CONNECT_TIMEOUT_MS = 10_000;
/** O que e da conversa com o proxy, e nao segue para o destino (nem volta dele). */
const HOP_BY_HOP = new Set(["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "proxy-connection", "te", "trailer", "upgrade"]);

/** `rawHeaders` (nome, valor, nome, valor...) sem os da conversa com o proxy. */
function endToEnd(raw: readonly string[], drop: readonly string[] = []): string[] {
  const kept: string[] = [];
  for (let index = 0; index + 1 < raw.length; index += 2) {
    const name = (raw[index] as string).toLowerCase();
    if (!HOP_BY_HOP.has(name) && !drop.includes(name)) kept.push(raw[index] as string, raw[index + 1] as string);
  }
  return kept;
}

class Refused extends Error {}

export async function startFilterProxy(options: FilterProxyOptions = {}): Promise<FilterProxy> {
  const policy = options.policy ?? publicDestinations();
  const dial = options.dial ?? ((address, port) => connect({ host: address, port }));
  const onRefused = options.onRefused ?? (({ host, port }, reason) => console.warn(`[proxy] recusado ${host}:${port}: ${reason}`));
  const sockets = new Set<Duplex>();
  const track = <S extends Duplex>(socket: S): S => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    return socket;
  };

  const attempt = (address: string, port: number): Promise<Socket> =>
    new Promise((resolve, reject) => {
      const socket = track(dial(address, port));
      const fail = (error: Error) => {
        socket.destroy();
        reject(error);
      };
      const timer = setTimeout(() => fail(new Error("connect timeout")), CONNECT_TIMEOUT_MS);
      socket.once("error", (error) => {
        clearTimeout(timer);
        fail(error);
      });
      socket.once("connect", () => {
        clearTimeout(timer);
        resolve(socket);
      });
    });

  /** Confere o destino e conecta no primeiro dos enderecos conferidos que atender. */
  const open = async (destination: Destination): Promise<Socket> => {
    let addresses: readonly string[];
    try {
      addresses = await policy(destination);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      onRefused(destination, reason);
      throw new Refused(reason);
    }
    let failure: unknown;
    for (const address of addresses) {
      try {
        return await attempt(address, destination.port);
      } catch (error) {
        failure = error;
      }
    }
    throw failure ?? new Error("no address");
  };

  const answerFor = (error: unknown): { status: string; body: string } =>
    error instanceof Refused
      ? { status: "403 Forbidden", body: `Endereço recusado: só a internet pública é alcançada daqui. ${error.message}` }
      : { status: "502 Bad Gateway", body: "O destino não respondeu." };

  const reply = (response: ServerResponse, status: number, body: string) => {
    response.writeHead(status, { "content-type": "text/plain; charset=utf-8", "content-length": Buffer.byteLength(body), connection: "close" }).end(body);
  };

  const forward = async (request: IncomingMessage, response: ServerResponse) => {
    let url: URL;
    try {
      url = new URL(request.url ?? "");
      if (url.protocol !== "http:") throw new Error("protocol");
    } catch {
      return reply(response, 400, "Só pedidos de proxy (http) e CONNECT.");
    }
    let upstream: Socket;
    try {
      upstream = await open({ host: url.hostname.replace(/^\[|\]$/g, ""), port: Number(url.port || 80), tunnel: false });
    } catch (error) {
      const { status, body } = answerFor(error);
      return reply(response, Number.parseInt(status, 10), body);
    }
    if (response.destroyed) return void upstream.destroy();
    const sent = httpRequest({
      createConnection: () => upstream,
      method: request.method,
      path: `${url.pathname}${url.search}`,
      headers: ["host", url.host, ...endToEnd(request.rawHeaders, ["host"])],
    });
    sent.on("response", (answer) => {
      response.writeHead(answer.statusCode ?? 502, endToEnd(answer.rawHeaders));
      answer.pipe(response);
      answer.on("error", () => response.destroy());
    });
    sent.on("error", () => (response.headersSent ? response.destroy() : reply(response, 502, "O destino não respondeu.")));
    response.once("close", () => upstream.destroy());
    request.pipe(sent);
  };

  const tunnel = async (request: IncomingMessage, client: Duplex, head: Buffer) => {
    track(client);
    client.on("error", () => client.destroy());
    const target = /^(\[[^\]]+\]|[^:/?#@\s[\]]+):(\d{1,5})$/.exec(request.url ?? "");
    const refuse = ({ status, body }: { status: string; body: string }) =>
      client.end(`HTTP/1.1 ${status}\r\ncontent-type: text/plain; charset=utf-8\r\ncontent-length: ${Buffer.byteLength(body)}\r\nconnection: close\r\n\r\n${body}`);
    if (!target) return void refuse({ status: "400 Bad Request", body: "Destino inválido." });
    let upstream: Socket;
    try {
      upstream = await open({ host: (target[1] as string).replace(/^\[|\]$/g, ""), port: Number(target[2]), tunnel: true });
    } catch (error) {
      return void refuse(answerFor(error));
    }
    if (client.destroyed) return void upstream.destroy();
    upstream.on("error", () => client.destroy());
    client.once("close", () => upstream.destroy());
    upstream.once("close", () => client.destroy());
    client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head.length > 0) upstream.write(head);
    upstream.pipe(client);
    client.pipe(upstream);
  };

  const server = createServer((request, response) => void forward(request, response).catch(() => response.destroy()));
  server.on("connect", (request, client, head) => void tunnel(request, client, head).catch(() => client.destroy()));
  server.on("connection", track);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, options.host ?? "127.0.0.1", () => resolve());
  });
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    port,
    async close() {
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      for (const socket of sockets) socket.destroy();
      await closed;
    },
  };
}
