import { lookup as dnsLookup } from "node:dns/promises";
import type { ClientRequest, IncomingMessage } from "node:http";
import { request as httpsRequest, type RequestOptions } from "node:https";
import { createUrlGuard, type DnsLookup } from "@repo/runtime/ssrf-guard";

export interface PublicFetchOptions {
  /** So dos testes: o DNS de mentira. */
  lookup?: DnsLookup;
  /** So dos testes: quem abre a conexao. */
  request?: (url: URL, options: RequestOptions, onResponse: (response: IncomingMessage) => void) => ClientRequest;
  /** Sem um byte por este tempo, a conexao cai. */
  idleMs?: number;
  /** O maximo de uma resposta. */
  maxBytes?: number;
}

const IDLE_MS = 5 * 60_000;
const MAX_BYTES = 32 * 1024 * 1024;

const systemLookup: DnsLookup = async (hostname) => (await dnsLookup(hostname, { all: true })).map(({ address }) => address);

/** Conecta aos enderecos que a guarda conferiu, e nao a um novo `lookup`, que um DNS malicioso poderia mudar. */
const pinnedTo = (addresses: readonly string[]): RequestOptions["lookup"] => {
  const found = addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  return (_hostname, options, callback) => {
    if (options.all) return callback(null, found);
    const [first] = found;
    return callback(null, first?.address ?? "", first?.family);
  };
};

/**
 * O `fetch` do endereco que a pessoa digitou (ADR 0098): so https, so para enderecos da internet publica, conferidos a cada
 * pedido, sem seguir redirecionamento e com teto de tempo parado e de tamanho. Devolve a resposta conforme ela chega.
 * Nao ha excecao para `localhost` nem fora de producao.
 */
export function createPublicFetch(options: PublicFetchOptions = {}): typeof globalThis.fetch {
  const { lookup = systemLookup, request: open = httpsRequest, idleMs = IDLE_MS, maxBytes = MAX_BYTES } = options;
  const guard = createUrlGuard(lookup);

  return async (input, init) => {
    const sent = new Request(input, init);
    const { url, addresses } = await guard.resolve(sent.url);
    if (url.protocol !== "https:") throw new TypeError("Only https addresses are allowed");
    const body = Buffer.from(await sent.arrayBuffer());
    const { signal } = sent;
    signal.throwIfAborted();

    return new Promise<Response>((resolve, reject) => {
      const failure = (error: Error): unknown => (signal.aborted ? signal.reason : error);
      const request = open(
        url,
        {
          method: sent.method,
          headers: { ...Object.fromEntries(sent.headers), "accept-encoding": "identity", "content-length": body.length },
          agent: false,
          signal,
          lookup: pinnedTo(addresses),
        },
        (response) => {
          const status = response.statusCode ?? 0;
          if (status < 200 || (status >= 300 && status < 400)) {
            request.destroy();
            return reject(new TypeError(`The address answered with a redirect or an unusable status (${status})`));
          }
          resolve(new Response(status === 204 || status === 205 ? null : bodyOf(response, maxBytes, failure), { status, headers: headersOf(response) }));
        },
      );
      request.setTimeout(idleMs, () => request.destroy(new Error("The address stopped answering")));
      request.on("error", (error) => reject(failure(error)));
      request.end(body);
    });
  };
}

function headersOf(response: IncomingMessage): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(response.headers)) {
    for (const item of [value ?? []].flat()) headers.append(name, item);
  }
  return headers;
}

function bodyOf(response: IncomingMessage, maxBytes: number, failure: (error: Error) => unknown): ReadableStream<Uint8Array> {
  let size = 0;
  let done = false;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      const finish = (end: () => void) => {
        if (done) return;
        done = true;
        end();
      };
      response.on("data", (chunk: Buffer) => {
        if (done) return;
        size += chunk.length;
        if (size > maxBytes) {
          finish(() => controller.error(new Error("The answer of the address is too large")));
          response.destroy();
          return;
        }
        controller.enqueue(new Uint8Array(chunk));
        if ((controller.desiredSize ?? 0) <= 0) response.pause();
      });
      response.on("end", () => finish(() => controller.close()));
      response.on("error", (error) => finish(() => controller.error(failure(error))));
      response.on("close", () => finish(() => controller.error(failure(new Error("The address closed the connection")))));
    },
    pull() {
      response.resume();
    },
    cancel() {
      done = true;
      response.destroy();
    },
  });
}
