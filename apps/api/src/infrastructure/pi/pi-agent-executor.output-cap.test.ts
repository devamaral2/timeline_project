import { afterEach, describe, expect, it, vi } from "vitest";
import { ToolCatalog } from "../../api-core/agents/agent-tool";
import { InMemoryAgentSessionStore } from "../../api-core/agents/agent-session-store";
import { loadAgentProfile } from "../../api-core/agents/agent-profile";
import { PiAgentExecutor } from "./pi-agent-executor";
import { MAX_OUTPUT_TOKENS } from "./pi-model-runtime";
import { openRouterStream } from "./testing/openrouter-stream";

/**
 * O catalogo do pi da a modelos como o Gemini um maximo de saida quase do tamanho do contexto, e o pi o manda inteiro
 * como `max_tokens`. O OpenRouter recusa (402) o pedido que o saldo nao cobriria no pior caso, mesmo que a resposta seja
 * curta: a estimativa do alimento falhava assim. O executor manda o mesmo teto das chamadas estruturadas.
 */
describe("PiAgentExecutor: teto de saida", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("manda ao OpenRouter um max_tokens no teto, e nao o maximo do catalogo", async () => {
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal("fetch", async (_url: unknown, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return openRouterStream('{"ok":true}');
    });
    const executor = new PiAgentExecutor({
      sessions: new InMemoryAgentSessionStore(), catalog: new ToolCatalog([]), keys: { openrouter: "chave-de-teste" },
    });

    const result = await executor.run({
      profile: { ...loadAgentProfile("refeicoes"), tools: [] },
      owner: { userId: "u1" },
      task: { id: "t1", requestId: "", stepId: "", now: new Date() },
      prompt: "200g de macarrão",
      ephemeral: true,
    });

    expect(result.status).toBe("completed");
    expect(bodies).toHaveLength(1);
    const sent = bodies[0]!.max_tokens ?? bodies[0]!.max_completion_tokens;
    expect(sent).toBe(MAX_OUTPUT_TOKENS);
  });
});
