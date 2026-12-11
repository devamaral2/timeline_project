import { describe, expect, it, vi } from "vitest";
import type { StructuredCompletionInput } from "../../api-core/agent/gateways/structured-completion.gateway";
import { AgentRunCancelledError, FastStageError, LlmUnavailableError } from "../../api-core/agent/errors/agent.errors";
import { withSchemaInstruction } from "../../api-core/agent/gateways/structured-completion.gateway";
import { isRetryableJobError } from "../jobs/jobs.service";
import { PiStructuredCompletionGateway, type PiStructuredCompletionDeps } from "./pi-structured-completion.gateway";
import { openRouterError, openRouterStream } from "./testing/openrouter-stream";

const input: StructuredCompletionInput = {
  system: "sys", user: "usr", schemaName: "plan", schema: { type: "object" }, timeoutMs: 1000,
};
type Fetch = NonNullable<PiStructuredCompletionDeps["fetch"]>;
const json = (value: unknown) => openRouterStream(JSON.stringify(value));
const gatewayWith = (request: Fetch, over: Partial<PiStructuredCompletionDeps> = {}) =>
  new PiStructuredCompletionGateway({
    keys: { openrouter: "key" }, fixed: { provider: "openrouter", model: "modelo-x" }, fetch: request, minRetryMs: 10, ...over,
  });
/** O corpo e os cabecalhos da chamada `n` (a partir de 0) que o pi mandou. */
/** O corpo que o servidor mandou ao provedor: so os campos que os testes leem. */
interface SentBody {
  messages: Array<{ content: unknown }>;
  reasoning: { effort: string };
  text: { format: unknown };
  [key: string]: unknown;
}
const sent = (request: ReturnType<typeof vi.fn>, n = 0) => {
  const [url, init] = request.mock.calls[n] as unknown as [string, RequestInit];
  return { url: String(url), headers: new Headers(init.headers), body: JSON.parse(String(init.body)) as SentBody };
};
/** Uma chamada que nao responde ate a vez dela ser abortada. */
const hang = (_url: unknown, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
  init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
});

describe("o modelo fixo do servidor", () => {
  it("manda o schema como json_schema, sem ferramentas, e devolve o JSON lido, o modelo e os tokens", async () => {
    const request = vi.fn(async () => openRouterStream(JSON.stringify({ ok: true }), { usage: { prompt: 120, completion: 7 } }));

    const result = await gatewayWith(request as unknown as Fetch).complete(input);

    expect(result).toEqual({ value: { ok: true }, modelName: "modelo-x", usage: { input: 120, output: 7 } });
    const { url, headers, body } = sent(request);
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(headers.get("Authorization")).toBe("Bearer key");
    expect(body).toMatchObject({
      model: "modelo-x", temperature: 0, provider: { sort: "latency" },
      messages: [{ role: "system", content: "sys" }, { role: "user", content: "usr" }],
      response_format: { type: "json_schema", json_schema: { name: "plan", strict: false, schema: { type: "object" } } },
    });
    expect(body).not.toHaveProperty("tools");
  });

  it("deixa o raciocinio desligado quando ninguem o pede", async () => {
    const request = vi.fn(async () => json({ ok: true }));
    await gatewayWith(request as unknown as Fetch).complete(input);
    expect(sent(request).body.reasoning).toEqual({ effort: "none" });
  });

  it("com raciocinio pedido, manda o esforco e devolve o que o modelo pensou", async () => {
    const request = vi.fn(async () => openRouterStream(JSON.stringify({ ok: true }), { reasoning: "O pedido fala de um almoço." }));

    const result = await gatewayWith(request as unknown as Fetch).complete({ ...input, reasoning: "low" });

    expect(result).toMatchObject({ value: { ok: true }, modelName: "modelo-x", reasoning: "O pedido fala de um almoço." });
    expect(sent(request).body.reasoning).toEqual({ effort: "low" });
  });

  it("sem pedir raciocinio, o que o modelo pensou nao volta", async () => {
    const request = vi.fn(async () => openRouterStream(JSON.stringify({ ok: true }), { reasoning: "pensei" }));
    expect(await gatewayWith(request as unknown as Fetch).complete(input)).not.toHaveProperty("reasoning");
  });

  it("sem chave ou sem modelo fixo, a indisponibilidade e do provedor", async () => {
    const request = vi.fn();
    await expect(gatewayWith(request as unknown as Fetch, { keys: {} }).complete(input)).rejects.toBeInstanceOf(LlmUnavailableError);
    await expect(gatewayWith(request as unknown as Fetch, { fixed: undefined }).complete(input)).rejects.toBeInstanceOf(LlmUnavailableError);
    expect(request).not.toHaveBeenCalled();
  });
});

describe("o orcamento de tempo e as falhas", () => {
  it("estourar o orcamento falha como timeout e NAO e retentavel", async () => {
    const error = await gatewayWith(hang as unknown as Fetch).complete({ ...input, timeoutMs: 40 }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(FastStageError);
    expect(error).toMatchObject({ reason: "timeout" });
    expect(isRetryableJobError(error)).toBe(false);
  });

  it("uma chamada que trava e refeita com o que sobrou do orcamento", async () => {
    let calls = 0;
    const request = vi.fn((url: unknown, init: RequestInit) => {
      calls += 1;
      return calls > 1 ? Promise.resolve(json({ ok: true })) : hang(url, init);
    });
    const startedAt = performance.now();

    const result = await gatewayWith(request as unknown as Fetch).complete({ ...input, timeoutMs: 400 });

    expect(result.value).toEqual({ ok: true });
    expect(request).toHaveBeenCalledTimes(2);
    expect(performance.now() - startedAt).toBeLessThan(800);
  });

  it("o teto da primeira tentativa vem de `attemptMs`", async () => {
    let calls = 0;
    const request = vi.fn((url: unknown, init: RequestInit) => {
      calls += 1;
      return calls > 1 ? Promise.resolve(json({ ok: true })) : hang(url, init);
    });
    const startedAt = performance.now();

    await gatewayWith(request as unknown as Fetch).complete({ ...input, timeoutMs: 2000, attemptMs: 50 });

    expect(request).toHaveBeenCalledTimes(2);
    expect(performance.now() - startedAt).toBeLessThan(1000);
  });

  it("duas tentativas travadas falham dentro do orcamento da etapa", async () => {
    const request = vi.fn(hang);
    const startedAt = performance.now();

    const error = await gatewayWith(request as unknown as Fetch).complete({ ...input, timeoutMs: 300 }).catch((e: unknown) => e);

    expect(error).toMatchObject({ name: "FastStageError", reason: "timeout" });
    expect(request).toHaveBeenCalledTimes(2);
    expect(performance.now() - startedAt).toBeLessThan(700);
  });

  it("falha do provedor nao e refeita aqui nem pelo SDK: o status segue para a fila decidir", async () => {
    const request = vi.fn(async () => openRouterError(503));

    await gatewayWith(request as unknown as Fetch).complete(input).catch(() => {});

    expect(request).toHaveBeenCalledTimes(1);
  });

  it("429 e 5xx guardam o status e sao retentaveis; 4xx nao", async () => {
    const failWith = (status: number) =>
      gatewayWith((async () => openRouterError(status)) as unknown as Fetch).complete(input).catch((e: unknown) => e);

    expect(isRetryableJobError(await failWith(429))).toBe(true);
    expect(isRetryableJobError(await failWith(503))).toBe(true);
    expect(isRetryableJobError(await failWith(400))).toBe(false);
    expect(await failWith(400)).toMatchObject({ reason: "provider", status: 400 });
  });

  it.each([
    ["resposta sem conteudo", () => openRouterStream("")],
    ["conteudo que nao e JSON", () => openRouterStream("nao e json")],
  ])("resposta inutilizavel: %s", async (_name, response) => {
    await expect(gatewayWith((async () => response()) as unknown as Fetch).complete(input))
      .rejects.toMatchObject({ name: "FastStageError", reason: "invalid" });
  });

  it("cancelamento de quem pediu nao e falha do provedor", async () => {
    const controller = new AbortController();
    const request = vi.fn(async () => { controller.abort(); throw new DOMException("aborted", "AbortError"); });

    await expect(gatewayWith(request as unknown as Fetch).complete({ ...input, signal: controller.signal }))
      .rejects.toBeInstanceOf(AgentRunCancelledError);
  });

  it("cancelar com a chamada em voo tambem para de esperar", async () => {
    const controller = new AbortController();
    const pending = gatewayWith(hang as unknown as Fetch).complete({ ...input, timeoutMs: 5000, signal: controller.signal });
    setTimeout(() => controller.abort(), 20);

    await expect(pending).rejects.toBeInstanceOf(AgentRunCancelledError);
  });
});

describe("o modelo que a pessoa escolheu para o pedido", () => {
  const chosen = { provider: "openrouter", model: "google/gemini-4-neon", effort: "max" } as const;

  it("a chamada vai ao modelo escolhido, no esforco dele, e devolve o que ele pensou", async () => {
    const request = vi.fn(async () => openRouterStream(JSON.stringify({ ok: true }), { reasoning: "Pensei bastante." }));

    const result = await gatewayWith(request as unknown as Fetch).complete({ ...input, model: chosen });

    expect(result).toMatchObject({ value: { ok: true }, modelName: "google/gemini-4-neon", reasoning: "Pensei bastante." });
    expect(sent(request).body).toMatchObject({ model: "google/gemini-4-neon" });
    expect(sent(request).body.reasoning.effort).toMatch(/high|max/);
  });

  it("o modelo escolhido recebe o formato tambem por escrito e a resposta cercada de crases e lida", async () => {
    const request = vi.fn(async () => openRouterStream("```json\n{\"ok\":true}\n```"));

    const result = await gatewayWith(request as unknown as Fetch).complete({ ...input, model: chosen });

    expect(result.value).toEqual({ ok: true });
    const { body } = sent(request);
    expect(body.messages[0].content).toBe(withSchemaInstruction("sys", { type: "object" }));
    expect(body.response_format).toMatchObject({ type: "json_schema" });
  });

  it("a escolha do OpenCode Go (opencode_go) vai ao opencode-go do pi, com a chave dela e o formato por escrito", async () => {
    const request = vi.fn(async () => json({ ok: true }));
    const gateway = gatewayWith(request as unknown as Fetch, { keys: { opencode_go: "chave-go" }, fixed: undefined });

    const result = await gateway.complete({ ...input, model: { provider: "opencode_go", model: "deepseek-v4.1-flash", effort: "low" } });

    expect(result).toMatchObject({ value: { ok: true }, modelName: "deepseek-v4.1-flash" });
    const { url, headers, body } = sent(request);
    expect(url).toBe("https://opencode.ai/inference/go/openai/v1/chat/completions");
    expect(headers.get("Authorization")).toBe("Bearer chave-go");
    expect(body).toMatchObject({ model: "deepseek-v4.1-flash" });
    expect(body.messages[0].content).toBe(withSchemaInstruction("sys", { type: "object" }));
  });

  it("a escolha no OpenRouter dispensa o modelo fixo do servidor", async () => {
    const request = vi.fn(async () => json({ ok: true }));
    const gateway = gatewayWith(request as unknown as Fetch, { fixed: undefined });
    await expect(gateway.complete({ ...input, model: chosen })).resolves.toMatchObject({ modelName: "google/gemini-4-neon" });
    await expect(gateway.complete(input)).rejects.toBeInstanceOf(LlmUnavailableError);
  });

  it("provedor escolhido sem chave neste ambiente falha em vez de trocar de modelo", async () => {
    const request = vi.fn(async () => json({ ok: true }));
    const selected = { ...input, model: { provider: "anthropic", model: "claude-haiku-5-5", effort: "low" } as const };

    await expect(gatewayWith(request as unknown as Fetch).complete(selected)).rejects.toBeInstanceOf(LlmUnavailableError);
    expect(request).not.toHaveBeenCalled();
  });

  it("o Claude Code da assinatura so conversa: a chamada estruturada vai ao modelo fixo", async () => {
    const request = vi.fn(async () => json({ ok: true }));

    const result = await gatewayWith(request as unknown as Fetch)
      .complete({ ...input, model: { provider: "claude_code", model: "opus", effort: "high" } });

    expect(result.modelName).toBe("modelo-x");
    expect(sent(request).body.model).toBe("modelo-x");
  });

  it("na Anthropic, o schema vai por escrito; com `strictSchema`, vai preso ao formato da saida", async () => {
    const request = vi.fn(async () => openRouterError(400));
    const gateway = gatewayWith(request as unknown as Fetch, { keys: { anthropic: "ak" } });
    const selected = { ...input, model: { provider: "anthropic", model: "claude-haiku-5-5", effort: "medium" } as const };

    await gateway.complete(selected).catch(() => {});
    await gateway.complete({ ...selected, strictSchema: true }).catch(() => {});

    const loose = sent(request, 0);
    expect(loose.url).toContain("api.anthropic.com");
    expect(JSON.stringify(loose.body.system)).toContain("# Formato da resposta");
    expect(loose.body.output_config).not.toHaveProperty("format");
    const strict = sent(request, 1);
    expect(strict.body.output_config).toMatchObject({ format: { type: "json_schema", schema: { type: "object" } } });
    expect(JSON.stringify(strict.body.system)).not.toContain("# Formato da resposta");
  });

  it("na OpenAI, o schema vai como formato da resposta, sem o modo estrito", async () => {
    const request = vi.fn(async () => openRouterError(400));
    const gateway = gatewayWith(request as unknown as Fetch, { keys: { openai: "ok" } });

    await gateway.complete({ ...input, model: { provider: "openai", model: "gpt-5-mini", effort: "low" } }).catch(() => {});

    const { url, body } = sent(request);
    expect(url).toContain("api.openai.com");
    expect(body.text.format).toMatchObject({ type: "json_schema", name: "plan", strict: false, schema: { type: "object" } });
  });
});
