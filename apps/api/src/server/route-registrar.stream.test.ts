import { afterEach, describe, expect, test } from "vitest";
import type { FastifyInstance } from "fastify";
import type { ApiStreamFrame, ApiStreamRoute } from "../http/api-route";
import { InMemoryIdempotencyStore } from "../http/idempotency/testing/in-memory-idempotency-store";
import { createFastifyInstance, MAX_STREAMS_PER_USER } from "./route-registrar";
import { badgeFor, registerApiRoutes } from "../testing/auth-badges";
import { BADGE_HEADER } from "@repo/runtime/auth-badge";

/** O cracha de quem abre o stream, como o auth o assinaria para este caminho. Aqui o `fetch` fala direto com a API. */
const badge = (path: string, userId = "user-1"): Record<string, string> => ({ [BADGE_HEADER]: badgeFor({ userId }, { method: "GET", url: path }) });

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const tick = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));

async function serve(route: ApiStreamRoute, options: { maxStreamsPerUser?: number } = {}): Promise<string> {
  app = createFastifyInstance();
  registerApiRoutes(app, [route], {
    idempotencyStore: new InMemoryIdempotencyStore(),
    logger: { warn() {}, error() {} },
    ...(options.maxStreamsPerUser === undefined ? {} : { maxStreamsPerUser: options.maxStreamsPerUser }),
  });
  return app.listen({ port: 0, host: "127.0.0.1" });
}

const streamRoute = (stream: ApiStreamRoute["stream"], extra: Partial<ApiStreamRoute> = {}): ApiStreamRoute => ({
  method: "GET",
  path: "/api/stream/:id",
  status: 200,
  statusWhenEmpty: 204,
  authentication: "gateway-session",
  stream,
  ...extra,
});

/** Espera o sinal abortar (o cliente foi embora ou o servidor fechou) e entao termina o iteravel. */
function untilAborted(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    signal.addEventListener("abort", () => resolve(), { once: true });
  });
}

/** Le o corpo ate o que `until` aceitar ou o fim, devolvendo o texto lido. */
async function readUntil(response: Response, until: (text: string) => boolean): Promise<string> {
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    if (until(text)) {
      await reader.cancel();
      break;
    }
  }
  return text;
}

describe("rota de stream (SSE)", () => {
  test("manda os cabecalhos e um comentario na hora e entrega cada frame sem esperar o fim do stream", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const url = await serve(
      streamRoute(async () =>
        (async function* (): AsyncGenerator<ApiStreamFrame> {
          yield { id: "1", data: { n: 1 } };
          await gate;
          yield { id: "2", data: { n: 2 } };
        })(),
      ),
    );

    const response = await fetch(`${url}/api/stream/x`, { headers: badge("/api/stream/x") });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    expect(response.headers.get("cache-control")).toBe("no-cache, no-transform");
    expect(response.headers.get("x-accel-buffering")).toBe("no");

    // O primeiro frame chega enquanto o segundo ainda nao existe: nada foi guardado ate o fim.
    const first = await readUntil(response, (text) => text.includes("id: 1"));
    expect(first).toContain(": open");
    expect(first).toContain('id: 1\ndata: {"n":1}\n\n');
    expect(first).not.toContain("id: 2");
    release();
  });

  test("escreve o comentario de sinal de vida e o frame sem id", async () => {
    const url = await serve(
      streamRoute(async () =>
        (async function* (): AsyncGenerator<ApiStreamFrame> {
          yield { comment: "keep-alive" };
          yield { data: "ola" };
        })(),
      ),
    );

    const response = await fetch(`${url}/api/stream/x`, { headers: badge("/api/stream/x") });
    const text = await response.text();

    expect(text).toContain(": keep-alive\n\n");
    expect(text).toContain('data: "ola"\n\n');
  });

  test("um erro antes de abrir ainda e a resposta de erro comum, e sem identidade e 401", async () => {
    const url = await serve(
      streamRoute(async () => {
        throw Object.assign(new Error("Agent run not found"), { status: 404 });
      }),
    );

    expect((await fetch(`${url}/api/stream/x`)).status).toBe(401);
    const missing = await fetch(`${url}/api/stream/x`, { headers: badge("/api/stream/x") });
    expect(missing.status).toBeGreaterThanOrEqual(400);
    expect(missing.headers.get("content-type")).not.toContain("text/event-stream");
  });

  test("sem frames para abrir, responde o status vazio (204)", async () => {
    const url = await serve(streamRoute(async () => undefined));

    const response = await fetch(`${url}/api/stream/x`, { headers: badge("/api/stream/x") });

    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
  });

  test("o cliente que desconecta aborta o signal do stream", async () => {
    let aborted = false;
    let opened!: () => void;
    const open = new Promise<void>((resolve) => (opened = resolve));
    const url = await serve(
      streamRoute(async (_request, signal) =>
        (async function* (): AsyncGenerator<ApiStreamFrame> {
          yield { comment: "start" };
          opened();
          await untilAborted(signal);
          aborted = true;
        })(),
      ),
    );

    const controller = new AbortController();
    const response = await fetch(`${url}/api/stream/x`, { headers: badge("/api/stream/x"), signal: controller.signal });
    await open;
    await readUntil(response, (text) => text.includes(": start"));
    controller.abort();
    await tick(100);

    expect(aborted).toBe(true);
  });

  test("fechar o servidor com um stream aberto termina logo, sem esperar o cliente", async () => {
    const url = await serve(
      streamRoute(async (_request, signal) =>
        (async function* (): AsyncGenerator<ApiStreamFrame> {
          yield { id: "1", data: 1 };
          await untilAborted(signal);
        })(),
      ),
    );
    const response = await fetch(`${url}/api/stream/x`, { headers: badge("/api/stream/x") });
    await readUntil(response, (text) => text.includes("id: 1"));
    // O cliente continua conectado (nao leu ate o fim nem cancelou): o servidor precisa fechar mesmo assim.
    const reader = (await fetch(`${url}/api/stream/x`, { headers: badge("/api/stream/x") })).body?.getReader();
    await reader?.read();

    const started = Date.now();
    await app?.close();
    app = undefined;

    expect(Date.now() - started).toBeLessThan(2000);
    await reader?.cancel().catch(() => undefined);
  });

  test("a rota recebe o cabecalho Last-Event-ID, o parametro e o usuario", async () => {
    let seen: unknown;
    const url = await serve(
      streamRoute(async ({ params, headers, actor }) => {
        seen = { id: params.id, last: headers["last-event-id"], user: actor.userId };
        return undefined;
      }),
    );

    await fetch(`${url}/api/stream/abc`, { headers: { ...badge("/api/stream/abc"), "Last-Event-ID": "7" } });

    expect(seen).toEqual({ id: "abc", last: "7", user: "user-1" });
  });

  test("cada pessoa tem um teto de streams abertos: o excesso responde 429, e as outras pessoas e as vagas liberadas seguem", async () => {
    const url = await serve(
      streamRoute(async (_request, signal) =>
        (async function* (): AsyncGenerator<ApiStreamFrame> {
          yield { comment: "aberto" };
          await untilAborted(signal);
        })(),
      ),
      { maxStreamsPerUser: 2 },
    );
    const open = (headers: Record<string, string>) => {
      const controller = new AbortController();
      return fetch(`${url}/api/stream/1`, { headers, signal: controller.signal }).then((response) => ({ response, controller }));
    };

    const first = await open(badge("/api/stream/1"));
    const second = await open(badge("/api/stream/1"));
    expect([first.response.status, second.response.status]).toEqual([200, 200]);

    const refused = await fetch(`${url}/api/stream/1`, { headers: badge("/api/stream/1") });
    expect(refused.status).toBe(429);
    expect(await refused.json()).toEqual({ error: "Too many open streams", limit: 2 });

    // Outra pessoa nao paga pelo excesso desta.
    const other = await open(badge("/api/stream/1", "user-2"));
    expect(other.response.status).toBe(200);

    // Fechar um stream devolve a vaga: o servidor so a ve quando o fechamento chega, entao se tenta ate abrir (sem espera fixa).
    first.controller.abort();
    let again = await open(badge("/api/stream/1"));
    for (let attempt = 0; again.response.status === 429 && attempt < 100; attempt += 1) {
      await tick(20);
      again = await open(badge("/api/stream/1"));
    }
    expect(again.response.status).toBe(200);

    for (const stream of [second, other, again]) stream.controller.abort();
  });

  test("o long poll (`longPoll`) nao conta no teto por pessoa", async () => {
    const url = await serve(
      streamRoute(async (_request, signal) =>
        (async function* (): AsyncGenerator<ApiStreamFrame> {
          yield { comment: "aberto" };
          await untilAborted(signal);
        })(),
        { longPoll: true },
      ),
      { maxStreamsPerUser: 1 },
    );
    const controllers = [new AbortController(), new AbortController(), new AbortController()];

    const responses = await Promise.all(controllers.map((controller) => fetch(`${url}/api/stream/1`, { headers: badge("/api/stream/1"), signal: controller.signal })));

    expect(responses.map((response) => response.status)).toEqual([200, 200, 200]);
    for (const controller of controllers) controller.abort();
  });

  test("sem a opcao, o teto e o padrao de dez streams por pessoa: o decimo primeiro responde 429", async () => {
    const url = await serve(
      streamRoute(async (_request, signal) =>
        (async function* (): AsyncGenerator<ApiStreamFrame> {
          yield { comment: "aberto" };
          await untilAborted(signal);
        })(),
      ),
    );
    const controllers: AbortController[] = [];
    for (let index = 0; index < MAX_STREAMS_PER_USER; index += 1) {
      const controller = new AbortController();
      controllers.push(controller);
      const response = await fetch(`${url}/api/stream/1`, { headers: badge("/api/stream/1"), signal: controller.signal });
      expect(response.status).toBe(200);
    }

    const refused = await fetch(`${url}/api/stream/1`, { headers: badge("/api/stream/1") });
    expect(refused.status).toBe(429);
    expect(await refused.json()).toEqual({ error: "Too many open streams", limit: MAX_STREAMS_PER_USER });
    expect(MAX_STREAMS_PER_USER).toBe(10);

    for (const controller of controllers) controller.abort();
  });
});

describe("os cabecalhos do stream", () => {
  test("o stream mantem a regra de cache dele e tambem nao deixa adivinhar o tipo", async () => {
    const base = await serve(streamRoute(async () => (async function* () { yield { data: { ok: true } }; })()));

    const response = await fetch(`${base}/api/stream/1`, { headers: badge("/api/stream/1") });
    expect([response.headers.get("cache-control"), response.headers.get("x-content-type-options")]).toEqual(["no-cache, no-transform", "nosniff"]);
    await response.text();
  });
});
