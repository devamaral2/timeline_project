/**
 * Os provedores de modelos que a pessoa pode ligar com a propria chave (spec #434): os do pi que pedem um dado so. So o
 * worker carrega isto; a API le o retrato publicado (`provider-catalog-repository.ts`).
 */
import { loadProviders } from "./builtin-model";
import type { ModelEffort } from "./model-catalog";
import { type Api, loadPi, type Model, type Pi, type Provider } from "./pi";
import type { ProviderModelSnapshot, ProviderSnapshot } from "./provider-catalog-repository";

export interface OfferedProvider {
  provider: Provider;
  /** So os modelos de conversa; nunca vazio. */
  models: Model<Api>[];
}

/** Fora por nome, com o motivo: o pi ate aceita so uma chave de alguns, mas ela nao basta ou nao e uma chave de API. */
const NOT_OFFERED: Record<string, string> = {
  "amazon-bedrock": "pede a regiao e credenciais da AWS",
  azure: "pede o endereco do recurso",
  "cloudflare-ai-gateway": "pede os ids da conta e do gateway",
  "cloudflare-workers-ai": "pede o id da conta",
  "google-vertex": "pede o projeto e a regiao",
  "github-copilot": "login de assinatura",
  "openai-codex": "login de assinatura",
  // Planos de assinatura com chave propria: os termos deles nao aceitam o servidor de um app (ADR 0072).
  "kimi-coding": "plano de assinatura, so para uso interativo",
  "qwen-token-plan": "plano de assinatura, sem servidor de app",
  "qwen-token-plan-cn": "plano de assinatura, sem servidor de app",
  "qwen-token-plan-individual": "plano de assinatura, sem servidor de app",
  "qwen-token-plan-individual-cn": "plano de assinatura, sem servidor de app",
  "xiaomi-token-plan-ams": "plano de assinatura, sem servidor de app",
  "xiaomi-token-plan-cn": "plano de assinatura, sem servidor de app",
  "xiaomi-token-plan-sgp": "plano de assinatura, sem servidor de app",
  zai: "plano de assinatura, so nas ferramentas da lista deles",
  "zai-coding-cn": "plano de assinatura, so nas ferramentas da lista deles",
};

/** As variantes `:batch` do OpenRouter nao conversam. */
function chatModels(pi: Pi, provider: Provider): Model<Api>[] {
  return provider
    .getModels()
    .filter((model): model is Model<Api> => pi.ai.getModelType(model) === "chat" && !model.id.endsWith(":batch"));
}

export async function offeredProviders(): Promise<OfferedProvider[]> {
  const [{ builtinProviders }, pi] = await Promise.all([loadProviders(), loadPi()]);
  return builtinProviders().flatMap((provider) => {
    if (Object.hasOwn(NOT_OFFERED, provider.id) || !provider.auth.apiKey) return [];
    const models = chatModels(pi, provider);
    // O endereco e o do pi, pronto: um com `{...}` ou vazio pede um dado a mais, que a pessoa nao informa.
    const usable = models.length > 0 && models.every((model) => /^https:\/\/[^{}]+$/.test(model.baseUrl));
    return usable ? [{ provider, models }] : [];
  });
}

function effortsOf(pi: Pi, model: Model<Api>): ModelEffort[] {
  const levels = new Set<string>(pi.ai.getSupportedThinkingLevels(model));
  const efforts: ModelEffort[] = (["low", "medium", "high"] as const).filter((level) => levels.has(level));
  // O maximo do seletor e o nivel mais alto que o modelo tiver acima de `high`; o pi ajusta `max` para `xhigh`.
  if (levels.has("xhigh") || levels.has("max")) efforts.push("max");
  return efforts;
}

/**
 * O modelo padrao de um provedor: o curado quando existe no catalogo; senao o primeiro em ordem de nome, que em varios
 * provedores e um modelo que ninguem escolheria (de pesquisa longa, de outra casa). Um teste confere cada id.
 */
export const CURATED_DEFAULT_MODELS: Readonly<Record<string, string>> = {
  anthropic: "claude-haiku-5-5",
  openai: "gpt-6.2-sol",
  openrouter: "google/gemini-4-neon",
  google: "gemini-3.8-flash",
  mistral: "mistral-medium-latest",
  xai: "grok-4.7",
  moonshotai: "kimi-k3",
  "moonshotai-cn": "kimi-k3",
  groq: "openai/gpt-oss-120b",
  huggingface: "openai/gpt-oss-120b",
  together: "moonshotai/Kimi-K3",
  minimax: "MiniMax-M4",
  "minimax-cn": "MiniMax-M4",
  opencode: "claude-haiku-5-5",
  "vercel-ai-gateway": "anthropic/claude-haiku-5.5",
};

function defaultModelOf(providerId: string, models: readonly ProviderModelSnapshot[]): string {
  const curated = CURATED_DEFAULT_MODELS[providerId];
  if (curated && models.some((model) => model.id === curated)) return curated;
  return models[0]?.id ?? "";
}

/** O que o worker publica: provedores e modelos em ordem de nome, sem endereco, custo nem nada de credencial. */
export async function providerSnapshot(): Promise<ProviderSnapshot[]> {
  const [offered, pi] = await Promise.all([offeredProviders(), loadPi()]);
  const byName = <T extends { name: string }>(left: T, right: T) => left.name.localeCompare(right.name, "pt-BR");
  return offered
    .map(({ provider, models }) => {
      const snapshots = models
        .map((model): ProviderModelSnapshot => ({ id: model.id, name: model.name, efforts: effortsOf(pi, model) }))
        .sort(byName);
      return {
        id: provider.id,
        name: provider.name,
        defaultModel: defaultModelOf(provider.id, snapshots),
        models: snapshots,
      };
    })
    .sort(byName);
}
