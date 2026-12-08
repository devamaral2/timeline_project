import { describe, expect, test, vi } from "vitest";
import { RetryableJobError } from "../jobs/jobs.service";
import { HermesClient, HermesRequestError, HermesRunInterruptedError, hermesSessionId, isNotDelivered } from "./hermes.client";
import type { AgentTraceDto } from "@repo/contracts";

const KEY = "k".repeat(32);

const sse = (events: object[], { tail = "" }: { tail?: string } = {}) =>
  new Response(
    new ReadableStream({
      start(controller) {
        const encoder = new TextEncoder();
        controller.enqueue(encoder.encode(": open\n\n"));
        for (const [index, event] of events.entries()) controller.enqueue(encoder.encode(`id: ${index}\ndata: ${JSON.stringify(event)}\n\n`));
        if (tail) controller.enqueue(encoder.encode(tail));
        controller.close();
      },
    }),
    { status: 200, headers: { "content-type": "text/event-stream" } },
  );

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** Um Hermes de mentira: roteia por metodo e caminho. */
function hermes(routes: {
  start?: () => Response | Promise<Response>;
  events?: () => Response | Promise<Response>;
  status?: () => Response | Promise<Response>;
  options?: (signal: AbortSignal | undefined) => Response | Promise<Response>;
}) {
  return vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (method === "POST" && url.endsWith("/v1/runs")) return (routes.start ?? (() => json({ run_id: "run_1" }, 202)))();
    if (method === "GET" && url.endsWith("/events")) return (routes.events ?? (() => sse([])))();
    if (method === "POST" && url.endsWith("/stop")) return json({ status: "stopping" });
    if (method === "GET" && url.includes("/api/model/options")) return (routes.options ?? (() => json({})))(init?.signal ?? undefined);
    if (method === "GET") return (routes.status ?? (() => json({ status: "running" })))();
    throw new Error(`unexpected ${method} ${url}`);
  });
}

function client(fetchImpl: typeof fetch, extra: { apiKey?: string | undefined; timeoutMs?: number; pollMs?: number; modelTimeoutMs?: number } = {}) {
  return new HermesClient({
    url: "http://hermes.test:8642/",
    apiKey: "apiKey" in extra ? extra.apiKey : KEY,
    timeoutMs: extra.timeoutMs,
    pollMs: extra.pollMs ?? 5,
    modelTimeoutMs: extra.modelTimeoutMs,
    fetch: fetchImpl,
  });
}

const completed = (output: string) => ({ event: "run.completed", run_id: "run_1", output });

describe("HermesClient", () => {
  test("starts a run on the session and returns the final text with the trace", async () => {
    const fetchImpl = hermes({
      events: () =>
        sse([
          { event: "reasoning.available", text: "Vou criar o artefato." },
          { event: "tool.started", tool: "mcp_braid_create_artifact", preview: "teste", tool_call_id: "c1" },
          { event: "tool.completed", tool: "mcp_braid_create_artifact", duration: 0.5, error: false, tool_call_id: "c1" },
          completed("Artefato criado."),
        ]),
    });
    const seen: AgentTraceDto[] = [];

    const reply = await client(fetchImpl).chat({ text: "crie um artefato", sessionId: "braid-u1-main", onTrace: (trace) => seen.push(trace) });

    expect(reply.text).toBe("Artefato criado.");
    expect(seen.some((trace) => trace.entries.some((entry) => entry.kind === "tool" && entry.status === "running"))).toBe(true);
    expect(reply.trace.status).toBe("done");
    expect(reply.trace.entries.map((entry) => [entry.kind, entry.label, entry.status])).toEqual([
      ["request", "Pedido", "done"],
      ["thought", "Pensou", "done"],
      ["tool", "Criou um artefato", "done"],
      ["answer", "Respondeu", "done"],
    ]);

    const [startUrl, startInit] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(startUrl).toBe("http://hermes.test:8642/v1/runs");
    expect(startInit.headers).toMatchObject({ authorization: `Bearer ${KEY}` });
    expect(JSON.parse(startInit.body as string)).toEqual({ input: "crie um artefato", session_id: "braid-u1-main" });
  });

  const configured = () => json({ model: "deepseek/deepseek-v4.1-flash-1017", provider: "openrouter", providers: [] });
  const modelFields = (trace: AgentTraceDto | undefined) =>
    (trace?.fields ?? []).filter((field) => field.label === "Modelo" || field.label === "Provedor").map((field) => [field.label, field.value]);

  test("when the run does not say its model, the trace takes the one Hermes is configured with", async () => {
    const fetchImpl = hermes({
      options: configured,
      events: () => sse([{ ...completed("ok"), runtime: { provider: "", model: "", route_source: "global" } }]),
    });

    const reply = await client(fetchImpl).chat({ text: "oi", sessionId: "braid-u1-main" });

    expect(modelFields(reply.trace)).toEqual([["Modelo", "deepseek/deepseek-v4.1-flash-1017"], ["Provedor", "openrouter"]]);
    const asked = fetchImpl.mock.calls.find(([input]) => String(input).includes("/api/model/options"));
    expect(String(asked?.[0])).toBe("http://hermes.test:8642/api/model/options?include_unconfigured=false");
    expect(asked?.[1]?.headers).toMatchObject({ authorization: `Bearer ${KEY}` });
  });

  test("the model the run reports wins over the configured one", async () => {
    const fetchImpl = hermes({
      options: configured,
      events: () => sse([{ ...completed("ok"), runtime: { provider: "anthropic", model: "claude-opus-5-5" } }]),
    });

    const reply = await client(fetchImpl).chat({ text: "oi", sessionId: "braid-u1-main" });

    expect(modelFields(reply.trace)).toEqual([["Modelo", "claude-opus-5-5"], ["Provedor", "anthropic"]]);
  });

  test("a failed run also keeps the configured model in its last trace", async () => {
    const fetchImpl = hermes({ options: configured, events: () => sse([{ event: "run.failed", error: "boom" }]) });
    const seen: AgentTraceDto[] = [];

    await expect(client(fetchImpl).chat({ text: "oi", sessionId: "s", onTrace: (trace) => seen.push(trace) })).rejects.toThrow("boom");

    expect(modelFields(seen.at(-1))).toEqual([["Modelo", "deepseek/deepseek-v4.1-flash-1017"], ["Provedor", "openrouter"]]);
  });

  test.each([
    ["the query fails", () => json({ error: "x" }, 500)],
    ["the reply has no model", () => json({ model: "", provider: "openrouter" })],
    ["the provider is one the app cannot name", () => json({ model: "hermes-4", provider: "nous" })],
    ["the reply is not JSON", () => new Response("<html>", { status: 200 })],
  ])("no model is recorded when %s, and the answer still comes", async (_case, options) => {
    const fetchImpl = hermes({ options, events: () => sse([completed("ok")]) });

    const reply = await client(fetchImpl).chat({ text: "oi", sessionId: "s" });

    expect(reply.text).toBe("ok");
    expect(modelFields(reply.trace)).toEqual([]);
  });

  test("a model query that hangs is dropped after its own short limit", async () => {
    const fetchImpl = hermes({
      options: (signal) => new Promise<Response>((_resolve, reject) => signal?.addEventListener("abort", () => reject(signal.reason), { once: true })),
      events: () => sse([completed("ok")]),
    });

    const reply = await client(fetchImpl, { modelTimeoutMs: 20 }).chat({ text: "oi", sessionId: "s" });

    expect(reply.text).toBe("ok");
    expect(modelFields(reply.trace)).toEqual([]);
  });

  test("the context travels in the same message after the text, and the trace shows only the text", async () => {
    const fetchImpl = hermes({ events: () => sse([completed("ok")]) });

    const reply = await client(fetchImpl).chat({ text: "coloque no projeto Casa", context: "Esta conversa tem o id C1.", sessionId: "braid-u1-C1" });

    const [, startInit] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(startInit.body as string)).toEqual({ input: "coloque no projeto Casa\n\nEsta conversa tem o id C1.", session_id: "braid-u1-C1" });
    expect(JSON.stringify(reply.trace)).not.toContain("id C1");
  });

  test("frames split across chunks and keepalive comments are handled", async () => {
    const payload = JSON.stringify(completed("ok"));
    const fetchImpl = hermes({
      events: () => {
        const encoder = new TextEncoder();
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(encoder.encode(`: keepalive\n\ndata: ${payload.slice(0, 10)}`));
              controller.enqueue(encoder.encode(`${payload.slice(10)}\n\n`));
              controller.close();
            },
          }),
        );
      },
    });

    await expect(client(fetchImpl).chat({ text: "oi", sessionId: "s" })).resolves.toMatchObject({ text: "ok" });
  });

  test("without a key it fails before touching the network", async () => {
    const fetchImpl = hermes({});

    await expect(client(fetchImpl, { apiKey: undefined }).chat({ text: "oi", sessionId: "s" })).rejects.toBeInstanceOf(HermesRequestError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test("when starting, 429 and 503 are retried by the queue; other statuses are not", async () => {
    for (const status of [429, 503]) {
      const failing = client(hermes({ start: () => json({}, status) }));
      await expect(failing.chat({ text: "oi", sessionId: "s" })).rejects.toBeInstanceOf(RetryableJobError);
    }
    for (const status of [400, 401, 500, 502]) {
      const failing = client(hermes({ start: () => json({}, status) }));
      const error = await failing.chat({ text: "oi", sessionId: "s" }).catch((cause: unknown) => cause);
      expect(error).toBeInstanceOf(HermesRequestError);
      expect(error).not.toBeInstanceOf(RetryableJobError);
    }
  });

  test("a refused connection while starting is left to the queue, which may retry it", async () => {
    const refused = vi.fn<typeof fetch>(async () => {
      throw new TypeError("fetch failed");
    });

    const error = await client(refused).chat({ text: "oi", sessionId: "s" }).catch((cause: unknown) => cause);

    expect(error).toBeInstanceOf(TypeError);
  });

  test("says when a turn provably never reached Hermes, and only then", async () => {
    const failure = (fetchImpl: typeof fetch, extra: { apiKey?: undefined; timeoutMs?: number } = {}) =>
      client(fetchImpl, extra).chat({ text: "oi", sessionId: "s" }).catch((cause: unknown) => cause);
    const throwing = (error: unknown) => vi.fn<typeof fetch>(async () => {
      throw error;
    });
    const network = (code: string) => new TypeError("fetch failed", { cause: Object.assign(new Error(code), { code }) });
    const hanging = vi.fn<typeof fetch>(async (_input, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
    }));

    // Antes de entregar: sem chave, sem conexao ou recusado na entrada.
    expect(isNotDelivered(await failure(hermes({}), { apiKey: undefined }))).toBe(true);
    for (const code of ["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT"]) {
      expect(isNotDelivered(await failure(throwing(network(code)))), code).toBe(true);
    }
    for (const status of [400, 401, 429, 503]) {
      expect(isNotDelivered(await failure(hermes({ start: () => json({}, status) }))), String(status)).toBe(true);
    }

    // Pode ter chegado: a conexao caiu depois do envio, o prazo estourou, o servidor errou, ou a execucao ja existia.
    expect(isNotDelivered(await failure(throwing(network("ECONNRESET"))))).toBe(false);
    expect(isNotDelivered(await failure(hanging, { timeoutMs: 20 }))).toBe(false);
    for (const status of [500, 502, 504]) {
      expect(isNotDelivered(await failure(hermes({ start: () => json({}, status) }))), String(status)).toBe(false);
    }
    expect(isNotDelivered(await failure(hermes({ events: () => sse([{ event: "run.failed" }]) })))).toBe(false);
  });

  test("a run that fails reports Hermes' error, never retried", async () => {
    const fetchImpl = hermes({ events: () => sse([{ event: "run.failed", error: "provider exploded" }]) });

    const error = await client(fetchImpl).chat({ text: "oi", sessionId: "s" }).catch((cause: unknown) => cause);

    expect(error).toBeInstanceOf(HermesRequestError);
    expect((error as Error).message).toBe("provider exploded");
  });

  test.each(["run.cancelled", "run.interrupted"])("a run Hermes reports as %s is an interruption, not a failure", async (event) => {
    const fetchImpl = hermes({ events: () => sse([{ event }]) });
    const error = await client(fetchImpl).chat({ text: "oi", sessionId: "s" }).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(HermesRunInterruptedError);
  });

  test.each(["cancelled", "interrupted"])("polling a run that ended as %s is an interruption; failed stays a failure", async (status) => {
    const stopped = hermes({ events: () => sse([]), status: () => json({ status }) });
    expect(await client(stopped).chat({ text: "oi", sessionId: "s" }).catch((cause: unknown) => cause)).toBeInstanceOf(HermesRunInterruptedError);

    const broken = hermes({ events: () => sse([]), status: () => json({ status: "failed", error: "boom" }) });
    const error = await client(broken).chat({ text: "oi", sessionId: "s" }).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(HermesRequestError);
    expect(error).not.toBeInstanceOf(HermesRunInterruptedError);
  });

  test("if the event stream drops, the result is read by polling the run", async () => {
    const statuses = [json({ status: "running" }), json({ status: "completed", output: "feito" })];
    const fetchImpl = hermes({
      events: () => sse([{ event: "tool.started", tool: "terminal", tool_call_id: "c1" }]),
      status: () => statuses.shift() as Response,
    });

    const reply = await client(fetchImpl).chat({ text: "oi", sessionId: "s" });

    expect(reply.text).toBe("feito");
    expect(reply.trace.entries.filter((entry) => entry.kind === "tool").map((entry) => entry.status)).toEqual(["done"]);
  });

  test("a lost connection after the run started is final, because Hermes may already have acted", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if ((init?.method ?? "GET") === "POST" && url.endsWith("/v1/runs")) return json({ run_id: "run_1" }, 202);
      if ((init?.method ?? "GET") === "POST") return json({});
      throw new TypeError("fetch failed");
    });

    const error = await client(fetchImpl).chat({ text: "oi", sessionId: "s" }).catch((cause: unknown) => cause);

    expect(error).toBeInstanceOf(HermesRequestError);
    expect(error).not.toBeInstanceOf(TypeError);
  });

  test("a timeout is final and asks Hermes to stop the run", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (method === "POST" && url.endsWith("/v1/runs")) return json({ run_id: "run_1" }, 202);
      if (method === "POST") return json({});
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      });
    });

    const error = await client(fetchImpl, { timeoutMs: 30 }).chat({ text: "oi", sessionId: "s" }).catch((cause: unknown) => cause);

    expect(error).toBeInstanceOf(HermesRequestError);
    expect((error as Error).message).toContain("timed out");
    await vi.waitFor(() =>
      expect(fetchImpl.mock.calls.some(([url, init]) => String(url).endsWith("/stop") && init?.method === "POST")).toBe(true),
    );
  });

  test("the session id keeps only header-safe characters", () => {
    expect(hermesSessionId("u 1", "01ARZ3NDEKTSV4RRFFQ69G5FAV")).toBe("braid-u_1-01ARZ3NDEKTSV4RRFFQ69G5FAV");
    expect(hermesSessionId("u1", "01ARZ3NDEKTSV4RRFFQ69G5FAV")).toBe("braid-u1-01ARZ3NDEKTSV4RRFFQ69G5FAV");
  });
});

describe("o MCP do pedido (Hermes de desenvolvimento, um para todas as worktrees)", () => {
  // O mesmo exemplo de `ops/hermes/plugins/braid-mcp-por-requisicao/test_plugin.py`: a API assina, o plugin confere.
  const mcp = { url: "http://host.docker.internal:3912/mcp", token: "t".repeat(40) };
  const LINE = `<braid-mcp url="${mcp.url}" sig="ad81da1b8525d4ca51a45a42aa9a4eb116b0aa0f5c491fa0ea2d7ed179755d2f"/>`;

  const inputSent = async (config: { mcp?: typeof mcp }, input: { text: string; context?: string }) => {
    const fetchImpl = hermes({ events: () => sse([completed("ok")]) });
    const seen: AgentTraceDto[] = [];
    await new HermesClient({ url: "http://hermes.test:8642/", apiKey: KEY, ...config, fetch: fetchImpl })
      .chat({ ...input, sessionId: "braid-u1-main", onTrace: (trace) => seen.push(trace) });
    const start = vi.mocked(fetchImpl).mock.calls.find(([url]) => String(url).endsWith("/v1/runs"));
    return { body: JSON.parse(String(start?.[1]?.body)) as { input: string }, seen };
  };

  test("cada execução leva a URL assinada no fim da entrada, depois do contexto, e nunca o token", async () => {
    const { body } = await inputSent({ mcp }, { text: "crie um artefato", context: "conversa c1" });

    expect(body.input).toBe(`crie um artefato\n\nconversa c1\n\n${LINE}`);
    expect(body.input).not.toContain(mcp.token);
  });

  test("sem MCP configurado, a entrada é só o que a pessoa escreveu", async () => {
    expect((await inputSent({}, { text: "oi" })).body.input).toBe("oi");
  });
});
