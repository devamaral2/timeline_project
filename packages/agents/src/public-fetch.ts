/**
 * O `fetch` para um endereco que a pessoa escreveu (ADR 0098). O `fetch` do Node resolveria o nome outra vez depois da
 * conferencia, e um DNS malicioso trocaria a resposta no meio: aqui a conexao vai ao endereco que a guarda de SSRF validou. So
 * `https` na porta 443, sem redirecionamento, com teto de tamanho e de silencio, e o corpo sai em fluxo, como o SSE pede.
 */
import type { LookupAddress } from "node:dns";
import { lookup as dnsLookup } from "node:dns/promises";
import type { IncomingMessage } from "node:http";
import { request as httpsRequest, type RequestOptions } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { Readable, Transform } from "node:stream";
import { createUrlGuard, type DnsLookup, UnsafeUrlError } from "@repo/runtime/ssrf-guard";

/** Muito acima da maior resposta de um modelo: so segura um servico que nunca para de mandar. */
export const PUBLIC_FETCH_MAX_BYTES = 64 * 1024 * 1024;
/** O mesmo que o `fetch` do Node espera pelos cabecalhos e entre dois pedacos do corpo. */
export const PUBLIC_FETCH_IDLE_MS = 300_000;

export interface PublicFetchOptions {
  /** So dos testes: o DNS e a conexao de mentira. Nada do ambiente chega aqui. */
  lookup?: DnsLookup;
  request?: typeof httpsRequest;
  maxBytes?: number;
  idleMs?: number;
}

const systemLookup: DnsLookup = async (hostname) => (await dnsLookup(hostname, { all: true })).map((entry) => entry.address);

/** Responde ao `net` so com os enderecos ja validados, seja qual for o nome pedido. */
function pinnedLookup(addresses: readonly string[]): LookupFunction {
  const entries = addresses.map((address): LookupAddress => ({ address, family: isIP(address) }));
  return (_hostname, options, callback) => {
    if (options.all) callback(null, entries);
    else callback(null, entries[0]?.address ?? "", entries[0]?.family);
  };
}

function limited(response: IncomingMessage, maxBytes: number): Readable {
  let size = 0;
  const limit = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      size += chunk.length;
      if (size > maxBytes) done(new Error(`The response is larger than ${maxBytes} bytes`));
      else done(null, chunk);
    },
  });
  response.on("error", (error) => limit.destroy(error));
  // Quem deixa de ler (o cancelamento da execucao) fecha a conexao.
  limit.on("close", () => response.destroy());
  return response.pipe(limit);
}

export function createPublicFetch(options: PublicFetchOptions = {}): typeof globalThis.fetch {
  const guard = createUrlGuard(options.lookup ?? systemLookup);
  const send = options.request ?? httpsRequest;
  const maxBytes = options.maxBytes ?? PUBLIC_FETCH_MAX_BYTES;
  const idleMs = options.idleMs ?? PUBLIC_FETCH_IDLE_MS;

  return async (input, init) => {
    const asked = new Request(input, init);
    const { url, addresses } = await guard.resolve(asked.url);
    if (url.protocol !== "https:" || url.port !== "") throw new UnsafeUrlError("Only https on port 443 is allowed");
    const body = asked.body ? Buffer.from(await asked.arrayBuffer()) : undefined;
    asked.signal.throwIfAborted();

    const headers: Record<string, string> = {};
    asked.headers.forEach((value, name) => {
      headers[name] = value;
    });
    delete headers.host;
    // O `node:https` nao descomprime.
    headers["accept-encoding"] = "identity";
    if (body) headers["content-length"] = String(body.length);

    const target: RequestOptions = {
      method: asked.method,
      headers,
      lookup: pinnedLookup(addresses),
      signal: asked.signal,
      ...(isIP(url.hostname) ? {} : { servername: url.hostname }),
    };
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      const request = send(url, target, resolve);
      request.setTimeout(idleMs, () => request.destroy(new Error(`The service sent nothing for ${idleMs} ms`)));
      request.on("error", reject);
      request.end(body);
    });

    const status = response.statusCode ?? 0;
    const encoding = response.headers["content-encoding"];
    const refusal =
      status >= 300 && status < 400 ? "The service answered with a redirect"
      : status < 200 || status > 599 ? `The service answered with status ${status}`
      : encoding && encoding !== "identity" ? `The service answered with an encoding that was not asked for (${encoding})`
      : undefined;
    if (refusal) {
      response.destroy();
      throw new Error(refusal);
    }
    const answered = new Headers();
    for (const [name, value] of Object.entries(response.headers)) {
      for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) answered.append(name, item);
    }
    if (status === 204 || status === 205) {
      response.resume();
      return new Response(null, { status, headers: answered });
    }
    return new Response(Readable.toWeb(limited(response, maxBytes)) as ReadableStream<Uint8Array>, { status, headers: answered });
  };
}
