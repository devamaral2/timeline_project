import { createServer, request as httpRequest, type RequestListener, type Server } from "node:http";
import type { AddressInfo, LookupFunction } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { checkProviderKey } from "./provider-key-check";
import { resolveProviderModel } from "./provider-model";
import { createPublicFetch, type PublicFetchOptions } from "./public-fetch";

const PUBLIC = "93.184.215.14";
const KEY = "chave-do-vault-0123456789abcdef";

let server: Server | undefined;
afterEach(() => new Promise<void>((resolve) => {
  if (!server) return resolve();
  server.closeAllConnections();
  server.close(() => resolve());
  server = undefined;
}));

/** O endereco publico de mentira: a conexao so sai para `127.0.0.1` depois de a guarda a ter autorizado, e `dialed` diz a quem. */
async function publicService(handler: RequestListener, options: PublicFetchOptions = {}) {
  let hits = 0;
  const dialed: unknown[] = [];
  const asked: string[] = [];
  const started = createServer((request, response) => {
    hits += 1;
    handler(request, response);
  });
  server = started;
  await new Promise<void>((resolve) => started.listen(0, "127.0.0.1", resolve));
  const { port } = started.address() as AddressInfo;
  const fetch = createPublicFetch({
    lookup: async () => [PUBLIC],
    request: (url, requestOptions, onResponse) => {
      asked.push(url.href);
      (requestOptions.lookup as LookupFunction)(url.hostname, { all: true }, (_error, addresses) => dialed.push(addresses));
      const { lookup: _lookup, agent: _agent, ...rest } = requestOptions;
      return httpRequest({ ...rest, host: "127.0.0.1", port, path: url.pathname }, onResponse);
    },
    ...options,
  });
  return { fetch, asked, dialed, hits: () => hits };
}

const post = { method: "POST", headers: { authorization: `Bearer ${KEY}` }, body: '{"a":"é"}' };

describe("o fetch do endereco que a pessoa digitou", () => {
  it("manda o corpo inteiro ao endereco conferido e entrega a resposta conforme ela chega", async () => {
    let received = "";
    let release: () => void = () => undefined;
    const { fetch, dialed } = await publicService((request, response) => {
      request.on("data", (chunk: Buffer) => (received += chunk.toString()));
      request.on("end", () => {
        response.writeHead(200, { "content-type": "text/event-stream" });
        response.write("um");
        release = () => response.end("dois");
      });
    });

    const response = await fetch("https://models.example.com/v1/chat/completions", post);
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    const first = await reader.read();
    release();
    const second = await reader.read();

    expect(response.headers.get("content-type")).toBe("text/event-stream");
    expect([first, second].map(({ value }) => new TextDecoder().decode(value))).toEqual(["um", "dois"]);
    expect((await reader.read()).done).toBe(true);
    expect(received).toBe(post.body);
    expect(dialed).toEqual([[{ address: PUBLIC, family: 4 }]]);
  });

  it.each([
    ["resolve para dentro", "https://models.example.com/v1", ["10.0.0.5"]],
    ["mistura um publico com um interno", "https://models.example.com/v1", [PUBLIC, "169.254.169.254"]],
    ["IPv6 interno", "https://models.example.com/v1", ["fd00::1"]],
    ["e um IP interno", "https://127.0.0.1/v1", []],
    ["e o localhost", "https://localhost/v1", [PUBLIC]],
    ["e um nome do cluster", "https://braid-auth.braid.svc.cluster.local/v1", [PUBLIC]],
    ["nao e https", "http://models.example.com/v1", [PUBLIC]],
  ])("nao abre a conexao quando o endereco %s", async (_case, url, addresses) => {
    const { fetch, hits, dialed } = await publicService((_request, response) => response.end(), { lookup: async () => addresses });
    await expect(fetch(url, post)).rejects.toThrow();
    expect(hits()).toBe(0);
    expect(dialed).toEqual([]);
  });

  it("confere o nome de novo a cada pedido", async () => {
    const answers = [[PUBLIC], ["127.0.0.1"]];
    const { fetch, hits } = await publicService((_request, response) => response.end("ok"), { lookup: async () => answers.shift() ?? [] });
    expect(await (await fetch("https://models.example.com/v1", post)).text()).toBe("ok");
    await expect(fetch("https://models.example.com/v1", post)).rejects.toThrow("non-public address");
    expect(hits()).toBe(1);
  });

  it("nao segue redirecionamento: a chave nao vai a outro lugar", async () => {
    const { fetch, hits } = await publicService((_request, response) => response.writeHead(307, { location: "http://169.254.169.254/" }).end());
    await expect(fetch("https://models.example.com/v1", post)).rejects.toThrow("redirect");
    expect(hits()).toBe(1);
  });

  it.each([600, 999])("o status %i, que o Response nao aceita, vira um erro de quem pediu e nao derruba o processo", async (status) => {
    const { fetch } = await publicService((_request, response) => response.writeHead(status).end("x"));
    await expect(fetch("https://models.example.com/v1", post)).rejects.toThrow("unusable status");
  });

  it("corta a resposta grande demais e a que para no meio", async () => {
    const large = await publicService((_request, response) => response.end("x".repeat(5_000)), { maxBytes: 1_000 });
    await expect((await large.fetch("https://models.example.com/v1", post)).text()).rejects.toThrow("too large");
    server?.close();
    const idle = await publicService((_request, response) => void response.writeHead(200).write("a"), { idleMs: 50 });
    await expect((await idle.fetch("https://models.example.com/v1", post)).text()).rejects.toThrow();
  });

  it("o cancelamento interrompe a resposta no meio", async () => {
    const { fetch } = await publicService((_request, response) => void response.writeHead(200).write("a"));
    const controller = new AbortController();
    const response = await fetch("https://models.example.com/v1", { ...post, signal: controller.signal });
    setTimeout(() => controller.abort(), 20);
    await expect(response.text()).rejects.toMatchObject({ name: "AbortError" });
  });

  it("leva a conferencia da chave e a conversa do pi ao endereco da pessoa, com a chave dela, e traz a resposta aos pedacos", async () => {
    const custom = { id: "custom-01a", name: "Exemplo", baseUrl: "https://models.example.com/v1", models: [{ id: "glimmer", name: "Glimmer" }] };
    const received: { authorization: string | undefined; body: Record<string, unknown> }[] = [];
    const { fetch, asked, dialed } = await publicService((request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        received.push({ authorization: request.headers.authorization, body: JSON.parse(Buffer.concat(chunks).toString()) });
        response.writeHead(200, { "content-type": "text/event-stream" });
        for (const content of ["ol", "á"]) response.write(`data: ${JSON.stringify({ id: "1", choices: [{ index: 0, delta: { content } }] })}\n\n`);
        response.end(`data: ${JSON.stringify({ id: "1", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
      });
    });

    expect(await checkProviderKey(custom.id, KEY, { custom, fetch })).toBe("accepted");
    const { model, streamFn } = await resolveProviderModel({ provider: custom.id, model: "glimmer" }, { apiKey: KEY, custom, fetch });
    const context = { messages: [{ role: "user", content: "oi", timestamp: 1 }] } as never;
    const answer = await (await streamFn(model, context, { maxRetries: 0 })).result();

    expect(answer).toMatchObject({ stopReason: "stop", content: [{ type: "text", text: "olá" }] });
    expect(asked).toEqual(["https://models.example.com/v1/chat/completions", "https://models.example.com/v1/chat/completions"]);
    expect(received).toHaveLength(2);
    for (const request of received) {
      expect(request).toMatchObject({ authorization: `Bearer ${KEY}`, body: { model: "glimmer", stream: true } });
    }
    expect(dialed).toEqual([[{ address: PUBLIC, family: 4 }], [{ address: PUBLIC, family: 4 }]]);
  });
});
