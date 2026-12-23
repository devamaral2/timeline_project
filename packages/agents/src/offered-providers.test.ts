import { describe, expect, it } from "vitest";
import { CURATED_DEFAULT_MODELS, providerSnapshot } from "./offered-providers";

/** Os provedores de uma chave so do pi instalado. Um provedor novo (ou que sai) numa troca de versao do pi passa por aqui. */
const OFFERED = [
  "ant-ling", "anthropic", "baseten", "cerebras", "deepseek", "fireworks", "google", "groq", "huggingface",
  "meta", "minimax", "minimax-cn", "mistral", "moonshotai", "moonshotai-cn", "nvidia", "openai",
  "opencode", "opencode-go", "openrouter", "radius", "together", "vercel-ai-gateway", "xai", "xiaomi",
];

/** Planos de assinatura com chave propria cujos termos nao aceitam o servidor de um app (ADR 0072). */
const SUBSCRIPTION_PLANS = [
  "kimi-coding", "qwen-token-plan", "qwen-token-plan-cn", "qwen-token-plan-individual", "qwen-token-plan-individual-cn",
  "xiaomi-token-plan-ams", "xiaomi-token-plan-cn", "xiaomi-token-plan-sgp", "zai", "zai-coding-cn",
];

async function installedPi() {
  // O pi so existe em ESM: carregado em tempo de execucao.
  const [{ builtinProviders }, { getModelType }] = await Promise.all([
    import("@earendil-works/pi-ai/providers/all"),
    import("@earendil-works/pi-ai"),
  ]);
  return { providers: builtinProviders(), getModelType };
}

describe("providerSnapshot", () => {
  it("o modelo padrao de cada provedor esta no catalogo, e todo padrao curado existe no pi instalado", async () => {
    const snapshot = await providerSnapshot();

    for (const provider of snapshot) expect(provider.models.map((model) => model.id), provider.id).toContain(provider.defaultModel);
    for (const [id, model] of Object.entries(CURATED_DEFAULT_MODELS)) {
      expect(snapshot.find((provider) => provider.id === id)?.defaultModel, id).toBe(model);
    }
  });

  it("traz os provedores de chave unica do pi instalado", async () => {
    const snapshot = await providerSnapshot();

    expect(snapshot.map((provider) => provider.id).sort()).toEqual([...OFFERED].sort());
  });

  it("os planos de assinatura que nao aceitam o servidor de um app ficam fora, e o pi ainda os tem com esses ids", async () => {
    const offered = (await providerSnapshot()).map((provider) => provider.id);
    const installed = (await installedPi()).providers.map((provider) => provider.id);

    for (const id of SUBSCRIPTION_PLANS) {
      expect(installed, id).toContain(id);
      expect(offered, id).not.toContain(id);
    }
  });

  it("nenhum provedor do retrato pede mais de um dado ao pi instalado", async () => {
    const snapshot = await providerSnapshot();
    const { providers, getModelType } = await installedPi();

    for (const { id } of snapshot) {
      const provider = providers.find((item) => item.id === id);
      const apiKey = provider?.auth.apiKey;
      if (!apiKey?.login) throw new Error(`${id}: sem login por chave`);

      // 1. O login pergunta um segredo, e so ele.
      const prompts: string[] = [];
      await apiKey.login({
        signal: new AbortController().signal,
        notify: () => {},
        prompt: async (prompt) => {
          prompts.push(prompt.type);
          return prompt.type === "select" ? (prompt.options[0]?.id ?? "") : "chave";
        },
      });
      expect(prompts, id).toEqual(["secret"]);

      // 2. A chave basta: nada e lido do ambiente nem de arquivo.
      const read: string[] = [];
      const auth = await apiKey.resolve({
        signal: new AbortController().signal,
        credential: { type: "api_key", key: "chave" },
        ctx: {
          env: async (name) => {
            read.push(name);
            return undefined;
          },
          fileExists: async (path) => {
            read.push(path);
            return false;
          },
        },
      });
      expect(auth?.auth, id).toEqual({ apiKey: "chave" });
      expect(read, id).toEqual([]);

      // 3. O endereco e do pi e esta completo (o Azure pede o nome do recurso; a Cloudflare, o id da conta).
      for (const model of provider?.getModels().filter((item) => getModelType(item) === "chat") ?? []) {
        expect(model.baseUrl, `${id}/${model.id}`).toMatch(/^https:\/\/[^{}]+$/);
      }
    }
  });

  it("cada modelo de conversa do pi vem com nome e com os esforcos da escala do seletor", async () => {
    const snapshot = await providerSnapshot();
    const byId = (provider: string, model: string) =>
      snapshot.find((item) => item.id === provider)?.models.find((item) => item.id === model);

    expect(byId("anthropic", "claude-opus-5-5")).toEqual({
      id: "claude-opus-5-5",
      name: expect.stringContaining("Opus"),
      efforts: ["low", "medium", "high", "xhigh", "max"],
    });
    // Sem raciocinio, sem esforco para escolher.
    expect(byId("mistral", "ministral-3b-2512")?.efforts).toEqual([]);
    for (const provider of snapshot) expect(provider.models.length, provider.id).toBeGreaterThan(0);
    // As variantes `:batch` nao conversam.
    expect(snapshot.flatMap((provider) => provider.models).filter((model) => model.id.endsWith(":batch"))).toEqual([]);
  });
});
