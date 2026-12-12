import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createNodeHttpPort } from "./http-port";

let server: Server | undefined;
afterEach(() => new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve())));

async function listen(handler: Parameters<typeof createServer>[1]): Promise<URL> {
  server = createServer(handler);
  await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
  return new URL(`http://app.test:${(server.address() as AddressInfo).port}/`);
}

describe("porta HTTP do node", () => {
  it("conecta ao endereco validado, mesmo com outro nome na URL, e nao segue redirecionamento", async () => {
    let host = "";
    const url = await listen((request, response) => {
      host = request.headers.host ?? "";
      if (request.url === "/redirect") {
        response.writeHead(302, { location: "http://169.254.169.254/" });
        return response.end();
      }
      response.writeHead(200, { "content-type": "text/plain" });
      response.end("conteudo");
    });
    const port = createNodeHttpPort();

    const ok = await port.get({ url, address: "127.0.0.1", maxBytes: 1000 });
    const redirect = await port.get({ url: new URL("/redirect", url), address: "127.0.0.1", maxBytes: 1000 });

    expect(ok).toMatchObject({ status: 200, body: "conteudo", truncated: false, headers: { "content-type": "text/plain" } });
    expect(host).toBe(url.host);
    expect(redirect).toMatchObject({ status: 302, headers: { location: "http://169.254.169.254/" } });
  });

  it("corta o corpo no limite", async () => {
    const url = await listen((_request, response) => {
      response.writeHead(200, { "content-type": "text/plain" });
      response.end("x".repeat(100_000));
    });

    const result = await createNodeHttpPort().get({ url, address: "127.0.0.1", maxBytes: 1000 });

    expect(result.truncated).toBe(true);
    expect(result.body.length).toBe(1000);
  });

  it("o AbortSignal cancela a requisicao", async () => {
    const url = await listen(() => undefined);
    const controller = new AbortController();

    const pending = createNodeHttpPort().get({ url, address: "127.0.0.1", maxBytes: 1000, signal: controller.signal });
    setTimeout(() => controller.abort(), 20);

    await expect(pending).rejects.toThrow();
  });
});
