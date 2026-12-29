import { createServer, request as httpRequest, type IncomingMessage, type RequestListener, type Server } from "node:http";
import type { request as httpsRequest, RequestOptions } from "node:https";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPublicFetch, type PublicFetchOptions } from "./public-fetch";

const PUBLIC = "93.184.216.34";
let server: Server | undefined;

afterEach(async () => {
  server?.closeAllConnections();
  await new Promise<void>((done) => (server ? server.close(() => done()) : done()));
  server = undefined;
});

/** Um servico de mentira no loopback. A conexao de verdade iria ao endereco que `lookup` devolve: ele fica em `connections`. */
async function service(listener: RequestListener, options: PublicFetchOptions = {}) {
  const started = createServer(listener);
  server = started;
  await new Promise<void>((done) => started.listen(0, "127.0.0.1", done));
  const { port } = started.address() as AddressInfo;
  const connections: { address: unknown; servername: string | undefined; url: string }[] = [];
  const request = ((url: URL, target: RequestOptions, onResponse: (response: IncomingMessage) => void) => {
    target.lookup?.(url.hostname, { all: true }, (_error, address) => connections.push({ address, servername: target.servername, url: url.href }));
    const { lookup: _lookup, servername: _servername, ...rest } = target;
    return httpRequest({ ...rest, host: "127.0.0.1", port, path: `${url.pathname}${url.search}` }, onResponse);
  }) as typeof httpsRequest;
  return { connections, fetch: createPublicFetch({ lookup: async () => [PUBLIC], request, ...options }) };
}

describe("createPublicFetch", () => {
  it("vai ao endereco conferido, com o nome no TLS, e entrega o corpo em pedacos", async () => {
    let received = "";
    const { fetch, connections } = await service((request, response) => {
      request.on("data", (chunk) => { received += chunk; });
      request.on("end", () => {
        response.writeHead(200, { "content-type": "text/event-stream", "x-encoding": String(request.headers["accept-encoding"]), "x-key": String(request.headers.authorization) });
        response.write("data: um\n\n");
        setTimeout(() => response.end("data: dois\n\n"), 20);
      });
    });

    const response = await fetch("https://models.exemplo.com/v1/chat", { method: "POST", body: '{"a":1}', headers: { authorization: "Bearer k", "accept-encoding": "gzip" } });

    const chunks: string[] = [];
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) chunks.push(Buffer.from(chunk).toString());
    expect(chunks).toEqual(["data: um\n\n", "data: dois\n\n"]);
    expect(received).toBe('{"a":1}');
    expect(response.headers.get("x-encoding")).toBe("identity");
    expect(response.headers.get("x-key")).toBe("Bearer k");
    expect(connections).toEqual([{ address: [{ address: PUBLIC, family: 4 }], servername: "models.exemplo.com", url: "https://models.exemplo.com/v1/chat" }]);
  });

  it.each([
    ["um nome que resolve para dentro", "https://models.exemplo.com/v1", ["10.0.0.5"]],
    ["um nome com um endereco publico e um interno", "https://models.exemplo.com/v1", [PUBLIC, "169.254.169.254"]],
    ["o loopback", "https://127.0.0.1/v1", [PUBLIC]],
    ["o loopback em numero", "https://2130706433/v1", [PUBLIC]],
    ["um servico do cluster", "https://auth.braid.svc.cluster.local/v1", [PUBLIC]],
    ["http", "http://models.exemplo.com/v1", [PUBLIC]],
    ["outra porta", "https://models.exemplo.com:6443/v1", [PUBLIC]],
  ])("%s nunca e chamado", async (_what, url, addresses) => {
    const request = vi.fn();
    const fetch = createPublicFetch({ lookup: async () => addresses, request: request as never });

    await expect(fetch(url, { headers: { authorization: "Bearer k" } })).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });

  it("nao segue redirecionamento, que levaria a chave junto", async () => {
    const { fetch, connections } = await service((_request, response) => response.writeHead(307, { location: "https://10.0.0.5/" }).end());

    await expect(fetch("https://models.exemplo.com/v1")).rejects.toThrow(/redirect/);
    expect(connections).toHaveLength(1);
  });

  it("corta a resposta que passa do teto e a que fica em silencio", async () => {
    const big = await service((_request, response) => response.end("x".repeat(2_000)), { maxBytes: 1_000 });
    await expect(big.fetch("https://models.exemplo.com/v1").then((response) => response.text())).rejects.toThrow();
    server?.close();

    const silent = await service(() => undefined, { idleMs: 30 });
    await expect(silent.fetch("https://models.exemplo.com/v1")).rejects.toThrow(/sent nothing/);
  });

  it("recusa um corpo comprimido, que ninguem pediu", async () => {
    const { fetch } = await service((_request, response) => response.writeHead(200, { "content-encoding": "gzip" }).end("x"));

    await expect(fetch("https://models.exemplo.com/v1")).rejects.toThrow(/encoding/);
  });

  it("o cancelamento fecha a conexao, antes e durante a resposta", async () => {
    let closed = 0;
    const { fetch } = await service((request, response) => {
      request.on("close", () => { closed += 1; });
      response.writeHead(200);
      response.write("comeco");
    });
    await expect(fetch("https://models.exemplo.com/v1", { signal: AbortSignal.abort() })).rejects.toThrow();
    expect(closed).toBe(0);

    const stop = new AbortController();
    const response = await fetch("https://models.exemplo.com/v1", { signal: stop.signal });
    stop.abort();
    await expect(response.text()).rejects.toThrow();
    await vi.waitFor(() => expect(closed).toBe(1));
  });

  it("um status de erro volta como resposta, para quem chama decidir", async () => {
    const { fetch } = await service((_request, response) => response.writeHead(401, { "content-type": "application/json" }).end('{"error":"x"}'));

    const response = await fetch("https://models.exemplo.com/v1");

    expect([response.status, await response.json()]).toEqual([401, { error: "x" }]);
  });
});
