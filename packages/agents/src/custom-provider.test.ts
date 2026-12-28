import { afterEach, describe, expect, it, vi } from "vitest";
import type { CustomProviderDefinition } from "./custom-provider-catalog";
import { checkProviderKey } from "./provider-key-check";
import { resolveProviderModel } from "./provider-model";

const KEY = "chave-do-vault-0123456789abcdef";
const AMBIENT = "sentinela-do-ambiente";
const custom: CustomProviderDefinition = {
  id: "custom-01a",
  name: "Exemplo",
  baseUrl: "https://models.example.com/v1",
  models: [{ id: "z-glimmer", name: "Glimmer" }, { id: "a-outro", name: "Outro" }],
};

const ANSWER = [
  { id: "1", choices: [{ index: 0, delta: { role: "assistant", content: "olá" } }] },
  { id: "1", choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 } },
].map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("") + "data: [DONE]\n\n";

function fakeService(status = 200) {
  const sent: { url: string; headers: Headers; body: Record<string, unknown>; redirect: string | undefined }[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    sent.push({ url: request.url, headers: request.headers, body: JSON.parse(await request.text()), redirect: init?.redirect });
    return status === 200 ? new Response(ANSWER, { headers: { "content-type": "text/event-stream" } }) : new Response("{}", { status });
  };
  return { sent, fetch };
}

afterEach(() => vi.unstubAllEnvs());

describe("o provedor que a pessoa acrescentou", () => {
  it("confere a chave com o primeiro modelo da lista, no endereco dela", async () => {
    const service = fakeService();
    expect(await checkProviderKey(custom.id, KEY, { custom, fetch: service.fetch })).toBe("accepted");
    expect(service.sent).toHaveLength(1);
    expect(service.sent[0]).toMatchObject({ url: "https://models.example.com/v1/chat/completions", redirect: "error", body: { model: "z-glimmer", max_tokens: 16 } });
    expect(service.sent[0]?.headers.get("authorization")).toBe(`Bearer ${KEY}`);
  });

  it.each([[401, "refused"], [404, "unreachable"], [500, "unreachable"]])("um status %i e %s", async (status, expected) => {
    expect(await checkProviderKey(custom.id, KEY, { custom, fetch: fakeService(status).fetch })).toBe(expected);
  });

  it.each([
    ["uma pagina", "<!doctype html><title>Site</title>", "text/html"],
    ["um JSON qualquer", '{"ok":true}', "application/json"],
    ["nada", "", "text/event-stream"],
  ])("um 200 com %s nao e uma chave aceita: o endereco nao e de um servico de modelos", async (_case, body, type) => {
    const fetch: typeof globalThis.fetch = async () => new Response(body, { headers: { "content-type": type } });
    expect(await checkProviderKey(custom.id, KEY, { custom, fetch })).toBe("unreachable");
  });

  it("responde uma conversa so com o que todo servico compativel aceita, sem nada do ambiente", async () => {
    for (const name of ["OPENAI_API_KEY", "OPENAI_ORG_ID", "OPENAI_PROJECT_ID"]) vi.stubEnv(name, AMBIENT);
    vi.stubEnv("OPENAI_BASE_URL", `https://${AMBIENT}.test`);
    const service = fakeService();
    const { model, streamFn } = await resolveProviderModel({ provider: custom.id, model: "a-outro" }, { apiKey: KEY, custom, fetch: service.fetch });
    const context = { systemPrompt: "Regras", messages: [{ role: "user", content: "oi", timestamp: 1 }] } as never;

    const answer = await (await streamFn(model, context, { maxRetries: 0, reasoning: "high" } as never)).result();

    expect(answer).toMatchObject({ stopReason: "stop", content: [{ type: "text", text: "olá" }], usage: { cost: { total: 0 } } });
    const [request] = service.sent;
    expect(request?.body).toMatchObject({ model: "a-outro", stream: true, messages: [{ role: "system" }, { role: "user" }] });
    for (const field of ["store", "reasoning_effort", "max_completion_tokens", "prompt_cache_retention"]) expect(request?.body, field).not.toHaveProperty(field);
    expect(JSON.stringify([request?.url, ...(request?.headers ?? []), request?.body])).not.toContain(AMBIENT);
  });

  it("so vale para o provedor da escolha, e um modelo fora da lista nao e chamado", async () => {
    const service = fakeService();
    await expect(resolveProviderModel({ provider: "custom-02b", model: "z-glimmer" }, { apiKey: KEY, custom, fetch: service.fetch })).rejects.toThrow();
    await expect(resolveProviderModel({ provider: custom.id, model: "nenhum" }, { apiKey: KEY, custom, fetch: service.fetch })).rejects.toThrow();
    await expect(resolveProviderModel({ provider: custom.id, model: "z-glimmer" }, { apiKey: KEY, fetch: service.fetch })).rejects.toThrow();
    expect(await checkProviderKey("custom-02b", KEY, { custom, fetch: service.fetch })).toBe("unreachable");
    expect(service.sent).toEqual([]);
  });

  it("sem um fetch dado, um endereco interno nao recebe a chave", async () => {
    const internal = { ...custom, baseUrl: "https://127.0.0.1/v1" };
    expect(await checkProviderKey(custom.id, KEY, { custom: internal })).toBe("unreachable");
    const { model, streamFn } = await resolveProviderModel({ provider: custom.id, model: "z-glimmer" }, { apiKey: KEY, custom: internal });
    const context = { messages: [{ role: "user", content: "oi", timestamp: 1 }] } as never;
    expect(await (await streamFn(model, context, { maxRetries: 0 })).result()).toMatchObject({ stopReason: "error" });
  });
});
