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
 * `DestinationPolicy`: `publicDestinations` e "so a internet publica", e `allowedDestinations` e a saida dos boxes na nuvem, uma
 * lista de nomes (ADR 0084).
 */

export interface Destination {
  host: string;
  port: number;
  /** `CONNECT`: um tunel de bytes, que o proxy nao le. */
  tunnel: boolean;
}

/** Os enderecos, ja conferidos, a que a conexao pode ir; recusa lancando (a mensagem chega a quem pediu). */
export type DestinationPolicy = (destination: Destination) => Promise<readonly string[]>;

/** Uma recusa que se explica sozinha: `message` e o corpo do `403`, e `statusText` vai na linha de estado dele. */
export class DestinationRefused extends Error {
  constructor(
    message: string,
    readonly statusText: string,
  ) {
    super(message);
    this.name = "DestinationRefused";
  }
}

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

/** Um nome com pelo menos um ponto e um final que comeca por letra: nem endereco IP, nem um sufixo como `.com`. */
const ALLOWED_NAME = /^([a-z0-9]([a-z0-9_-]*[a-z0-9])?\.)+[a-z]([a-z0-9-]*[a-z0-9])?$/;
const HOST_NAME = /^[a-z0-9_-]+(\.[a-z0-9_-]+)*$/;
const normalizeName = (name: string) => name.toLowerCase().replace(/\.$/, "");

/**
 * A lista de destinos como ela vem da configuracao: entradas separadas por virgula ou espaco, cada uma um nome exato
 * (`github.com`) ou um sufixo comecado por ponto (`.githubusercontent.com`, que vale para os subdominios e nao para o nome
 * sozinho). Curinga, endereco, porta, URL e lista vazia sao recusados: quem le a configuracao nao sobe.
 */
export function parseAllowedHosts(text: string): string[] {
  const entries = text.split(/[\s,]+/).filter((entry) => entry !== "");
  if (entries.length === 0) throw new Error("The list of destinations is empty");
  return entries.map((entry) => {
    const suffix = entry.startsWith(".");
    const name = normalizeName(suffix ? entry.slice(1) : entry);
    if (!ALLOWED_NAME.test(name)) throw new Error(`Not a name or a suffix starting with a dot: ${entry}`);
    return suffix ? `.${name}` : name;
  });
}

/**
 * So os nomes da lista, so por `CONNECT` na 443, e so enquanto resolvem para a internet publica. O nome e conferido na lista
 * antes de qualquer consulta: um nome consultado tambem e uma saida. `where` diz, na recusa, onde a lista muda.
 */
export function allowedDestinations({
  allow,
  where,
  ...guard
}: {
  allow: readonly string[];
  where: string;
  lookup?: DnsLookup;
  interfaces?: typeof networkInterfaces;
}): DestinationPolicy {
  const reachable = publicDestinations(guard);
  return async ({ host, port, tunnel }) => {
    if (!tunnel || port !== 443) {
      throw new DestinationRefused(
        `Do box so se sai por HTTPS (CONNECT na porta 443); ${host}:${port} foi recusado.`,
        "So CONNECT na porta 443",
      );
    }
    const name = normalizeName(host);
    const listed = HOST_NAME.test(name) && allow.some((entry) => (entry.startsWith(".") ? name.endsWith(entry) : name === entry));
    if (!listed) {
      throw new DestinationRefused(
        `O destino ${host} nao esta na lista de saida do box. Para liberar, acrescente o nome em ${where} (docs/runbook/agent-box.md).`,
        `Fora da lista: ${host}. Mude ${where}`,
      );
    }
    return reachable({ host: name, port, tunnel });
  };
}

/**
 * A conferencia de quem tem outro proxy adiante e nao resolve nomes: os literais e os nomes que so existem dentro de uma rede sao
 * recusados aqui; o nome segue como veio, e quem o resolve e confere o endereco e o proxy adiante. O endereco devolvido nao e usado.
 */
const literalDestinations = () => publicDestinations({ lookup: async () => ["1.1.1.1"] });

export interface FilterProxyOptions {
  /** Padrao: `publicDestinations()`, ou, com `upstream`, o que se confere sem DNS. */
  policy?: DestinationPolicy;
  /**
   * `http://<endereco>:<porta>` de um proxy adiante, por onde tudo que a politica deixa passar sai, pelo nome: o filtro do navegador
   * do box na nuvem, encadeado no proxy da lista (ADR 0084). A resposta dele volta como veio, a recusa inclusive.
   */
  upstream?: string;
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

class Refused extends Error {
  constructor(readonly reason: unknown) {
    super(reason instanceof Error ? reason.message : String(reason));
  }
}

export async function startFilterProxy(options: FilterProxyOptions = {}): Promise<FilterProxy> {
  const upstream = options.upstream ? new URL(options.upstream) : undefined;
  const policy = options.policy ?? (upstream ? literalDestinations() : publicDestinations());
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

  /** Confere o destino e conecta no primeiro dos enderecos conferidos que atender, ou no proxy adiante. */
  const open = async (destination: Destination): Promise<Socket> => {
    let addresses: readonly string[];
    try {
      addresses = await policy(destination);
    } catch (error) {
      const refused = new Refused(error);
      onRefused(destination, refused.message);
      throw refused;
    }
    if (upstream) return attempt(upstream.hostname.replace(/^\[|\]$/g, ""), Number(upstream.port || 80));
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

  const answerFor = (error: unknown): { code: number; statusText: string; body: string } => {
    if (!(error instanceof Refused)) return { code: 502, statusText: "Bad Gateway", body: "O destino não respondeu." };
    const { reason } = error;
    // A linha de estado so leva ASCII imprimivel: o nome vem de quem pediu.
    if (reason instanceof DestinationRefused) return { code: 403, statusText: reason.statusText.replace(/[^\x20-\x7e]/g, "?"), body: reason.message };
    return { code: 403, statusText: "Forbidden", body: `Endereço recusado: só a internet pública é alcançada daqui. ${error.message}` };
  };

  const reply = (response: ServerResponse, { code, statusText, body }: ReturnType<typeof answerFor>) => {
    response.writeHead(code, statusText, { "content-type": "text/plain; charset=utf-8", "content-length": Buffer.byteLength(body), connection: "close" }).end(body);
  };

  const forward = async (request: IncomingMessage, response: ServerResponse) => {
    let url: URL;
    try {
      url = new URL(request.url ?? "");
      if (url.protocol !== "http:") throw new Error("protocol");
    } catch {
      return reply(response, { code: 400, statusText: "Bad Request", body: "Só pedidos de proxy (http) e CONNECT." });
    }
    const destination = { host: url.hostname.replace(/^\[|\]$/g, ""), port: Number(url.port || 80), tunnel: false };
    let next: Socket;
    try {
      next = await open(destination);
    } catch (error) {
      return reply(response, answerFor(error));
    }
    if (response.destroyed) return void next.destroy();
    const sent = httpRequest({
      createConnection: () => next,
      method: request.method,
      // Um proxy adiante recebe a URL inteira (sem credencial); o destino, so o caminho.
      path: upstream ? `http://${url.host}${url.pathname}${url.search}` : `${url.pathname}${url.search}`,
      headers: ["host", url.host, ...endToEnd(request.rawHeaders, ["host"])],
    });
    sent.on("response", (answer) => {
      if (upstream && answer.statusCode === 403) onRefused(destination, answer.statusMessage ?? "");
      response.writeHead(answer.statusCode ?? 502, endToEnd(answer.rawHeaders));
      answer.pipe(response);
      answer.on("error", () => response.destroy());
    });
    sent.on("error", () => (response.headersSent ? response.destroy() : reply(response, answerFor(undefined))));
    response.once("close", () => next.destroy());
    request.pipe(sent);
  };

  const tunnel = async (request: IncomingMessage, client: Duplex, head: Buffer) => {
    track(client);
    client.on("error", () => client.destroy());
    const target = /^(\[[^\]]+\]|[^:/?#@\s[\]]+):(\d{1,5})$/.exec(request.url ?? "");
    const refuse = ({ code, statusText, body }: ReturnType<typeof answerFor>) =>
      client.end(`HTTP/1.1 ${code} ${statusText}\r\ncontent-type: text/plain; charset=utf-8\r\ncontent-length: ${Buffer.byteLength(body)}\r\nconnection: close\r\n\r\n${body}`);
    if (!target) return void refuse({ code: 400, statusText: "Bad Request", body: "Destino inválido." });
    const destination = { host: (target[1] as string).replace(/^\[|\]$/g, ""), port: Number(target[2]), tunnel: true };
    let next: Socket;
    try {
      next = await open(destination);
    } catch (error) {
      return void refuse(answerFor(error));
    }
    if (client.destroyed) return void next.destroy();
    next.on("error", () => client.destroy());
    client.once("close", () => next.destroy());
    next.once("close", () => client.destroy());
    if (upstream) {
      // O `CONNECT` segue adiante e a resposta dele, sim ou nao, e a que quem pediu recebe.
      next.once("data", (data: Buffer) => {
        const status = data.toString("latin1").split("\r\n")[0] as string;
        if (!/^HTTP\/1\.[01] 200 /.test(status)) onRefused(destination, status);
      });
      next.write(`CONNECT ${request.url} HTTP/1.1\r\nHost: ${request.url}\r\n\r\n`);
    } else {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    }
    if (head.length > 0) next.write(head);
    next.pipe(client);
    client.pipe(next);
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
