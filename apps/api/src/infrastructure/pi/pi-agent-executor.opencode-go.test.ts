import { afterEach, describe, expect, it, vi } from "vitest";
import { ToolCatalog } from "../../api-core/agents/agent-tool";
import { InMemoryAgentSessionStore } from "../../api-core/agents/agent-session-store";
import { loadAgentProfile } from "../../api-core/agents/agent-profile";
import { CatalogModelLists } from "../../api-core/requests/model-catalog";
import { PiAgentExecutor } from "./pi-agent-executor";
import { PiModels, piProviderOf, resolveModel } from "./pi-model-runtime";
import { openRouterStream } from "./testing/openrouter-stream";

/**
 * O OpenCode Go (ADR 0038): no contrato o provedor e `opencode_go` (snake_case, como `claude_code`), no pi e
 * `opencode-go`. A traducao e uma so, em `piProviderOf`, e o executor e o gateway estruturado a usam.
 */
describe("o provedor opencode_go no pi", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  const run = (executor: PiAgentExecutor, selection: { provider: "opencode_go"; model: string; effort: "low" | "medium" }) =>
    executor.run({
      profile: { ...loadAgentProfile("refeicoes"), tools: [] },
      owner: { userId: "u1" },
      task: { id: "t1", requestId: "", stepId: "", now: new Date() },
      prompt: "200g de macarrão",
      selection,
      ephemeral: true,
    });

  it("traduz so o opencode_go; os outros provedores tem o id do pi", () => {
    expect(piProviderOf("opencode_go")).toBe("opencode-go");
    for (const provider of ["anthropic", "openai", "openrouter"] as const) expect(piProviderOf(provider)).toBe(provider);
  });

  it("a escolha {opencode_go, deepseek-v4.1-flash} chega ao pi como opencode-go, com a chave do OPENCODE_GO_API_KEY", async () => {
    // A chave que o pi procura sozinho no ambiente (OPENCODE_API_KEY) e uma isca: se a nossa nao fosse passada, ela apareceria.
    vi.stubEnv("OPENCODE_API_KEY", "isca-do-ambiente");
    const calls: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = [];
    vi.stubGlobal("fetch", async (url: unknown, init?: RequestInit) => {
      calls.push({ url: String(url), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) });
      return openRouterStream('{"ok":true}');
    });
    const executor = new PiAgentExecutor({
      sessions: new InMemoryAgentSessionStore(), catalog: new ToolCatalog([]), keys: { opencode_go: "chave-do-opencode-go" },
    });

    const result = await run(executor, { provider: "opencode_go", model: "deepseek-v4.1-flash", effort: "medium" });

    expect(result.status).toBe("completed");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://opencode.ai/inference/go/openai/v1/chat/completions");
    expect(calls[0]!.body.model).toBe("deepseek-v4.1-flash");
    expect(calls[0]!.headers.get("Authorization")).toBe("Bearer chave-do-opencode-go");
  });

  it("sem OPENCODE_GO_API_KEY o executor diz que o provedor nao esta ligado, sem chamar a rede", async () => {
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    const executor = new PiAgentExecutor({ sessions: new InMemoryAgentSessionStore(), catalog: new ToolCatalog([]), keys: {} });

    const result = await run(executor, { provider: "opencode_go", model: "deepseek-v4.1-flash", effort: "low" });

    expect(result).toMatchObject({ status: "failed", failure: { code: "unavailable" } });
    expect(request).not.toHaveBeenCalled();
  });

  it("todo modelo da lista do seletor existe no catalogo do pi (nenhum cai no molde de outro modelo)", async () => {
    const { runtime } = await new PiModels().get();
    const listed = await new CatalogModelLists(fetch, () => 0).models("opencode_go");
    expect(listed.length).toBeGreaterThan(0);
    for (const { id } of listed) {
      expect(runtime.getModel("opencode-go", id), id).toBeDefined();
      expect(resolveModel(runtime, { provider: "opencode_go", model: id })?.provider).toBe("opencode-go");
    }
  });
});
