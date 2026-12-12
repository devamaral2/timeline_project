/**
 * O catalogo de modelos que o seletor do modo modelo oferece (ADR 0019), sem o pi: a API o le por `@repo/agents/catalog`
 * para servir `GET /api/requests/model/options` sem carregar o runtime dos agentes (so ESM). Nada aqui importa o pi,
 * o banco ou o dominio; as chaves dos provedores e o HTTP entram por parametro.
 *
 * O provedor `claude_code` (assinatura do Claude) nao e daqui: ele entra por cima, com a lista que o proprio `claude`
 * anuncia, na fatia que move o `ClaudeCodeAgent`.
 */

/** Os provedores do catalogo fechado: a API da Anthropic, a da OpenAI e o OpenRouter. */
export type CatalogProvider = "anthropic" | "openai" | "openrouter";

/** Quanto o modelo pensa, na escala do seletor. Cada provedor a traduz (ver `thinkingLevelFor`). */
export type ModelEffort = "low" | "medium" | "high" | "max";

/** O que o usuario escolheu para uma chamada: o provedor, o id do modelo nele e o esforco. */
export interface ModelChoice {
  provider: string;
  model: string;
  effort: ModelEffort;
}

export interface ModelOption {
  id: string;
  /** O nome curto que o seletor mostra ("Opus 5.5"). */
  name: string;
}

export interface ProviderOption {
  id: CatalogProvider;
  name: string;
  models: ModelOption[];
  /** O modelo que o seletor marca ao trocar para este provedor. */
  defaultModel: string;
}

export interface ModelOptions {
  providers: ProviderOption[];
  efforts: ModelEffort[];
  default: ModelChoice;
}

/** A chave de cada provedor ligado; um provedor sem chave nao aparece. */
export type ProviderKeys = Partial<Record<CatalogProvider, string>>;

/**
 * Os modelos por provedor, na ordem em que aparecem. Na Anthropic e na OpenAI a lista e fechada: o pedido so aceita um
 * modelo daqui. No OpenRouter ela vem da API dele (todo modelo que usa ferramentas), e esta lista curta so vale quando
 * a dele nao responde.
 */
const CATALOG: Record<CatalogProvider, Omit<ProviderOption, "id">> = {
  anthropic: {
    name: "Anthropic",
    defaultModel: "claude-haiku-5-5",
    models: [
      { id: "claude-fable-5-2", name: "Fable 5.2" },
      { id: "claude-opus-5-5", name: "Opus 5.5" },
      { id: "claude-sonnet-5-5", name: "Sonnet 5.5" },
      { id: "claude-haiku-5-5", name: "Haiku 5.5" },
    ],
  },
  openai: {
    name: "OpenAI",
    defaultModel: "gpt-6.2-sol",
    models: [
      { id: "gpt-6.2-astra", name: "GPT-6.2 Astra" },
      { id: "gpt-6.2-sol", name: "GPT-6.2 Sol" },
      { id: "gpt-6.1-terra", name: "GPT-6.1 Terra" },
      { id: "gpt-6-luna", name: "GPT-6 Luna" },
    ],
  },
  openrouter: {
    name: "OpenRouter",
    defaultModel: "google/gemini-4-neon",
    models: [
      { id: "google/gemini-4-neon", name: "Gemini 4 Neon" },
      { id: "x-ai/grok-4.7", name: "Grok 4.7" },
      { id: "deepseek/deepseek-v4-pro", name: "DeepSeek V4 Pro" },
      { id: "moonshotai/kimi-k3.1-pro", name: "Kimi K3.1 Pro" },
      { id: "qwen/qwen4-max", name: "Qwen4 Max" },
      { id: "z-ai/glm-5.3", name: "GLM 5.3" },
    ],
  },
};

const PROVIDER_ORDER: CatalogProvider[] = ["anthropic", "openai", "openrouter"];
export const MODEL_EFFORTS: readonly ModelEffort[] = ["low", "medium", "high", "max"];
export const DEFAULT_EFFORT: ModelEffort = "medium";

/** O provedor e um dos tres do catalogo fechado. */
export function isCatalogProvider(provider: string): provider is CatalogProvider {
  return (PROVIDER_ORDER as string[]).includes(provider);
}

/** O nome de exibicao do provedor, ou `undefined` para um que o catalogo nao conhece. */
export function providerName(provider: string): string | undefined {
  return provider in CATALOG ? CATALOG[provider as CatalogProvider].name : undefined;
}

/** A lista curada de um provedor (copia): a da Anthropic e da OpenAI, e o reserva do OpenRouter. */
export function curatedModels(provider: CatalogProvider): ModelOption[] {
  return CATALOG[provider].models.map((model) => ({ ...model }));
}

/** O nivel de raciocinio do pi para um esforco do seletor. O maximo e o `xhigh` no OpenRouter, que o traduz para todo modelo. */
export function thinkingLevelFor(effort: ModelEffort, provider: string): "low" | "medium" | "high" | "xhigh" | "max" {
  if (effort === "max") return provider === "openrouter" ? "xhigh" : "max";
  return effort;
}

/** As chaves dos provedores no ambiente (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`); vazia vale como ausente. */
export function providerKeysFromEnv(env: Readonly<Record<string, string | undefined>>): ProviderKeys {
  return {
    ...(env.ANTHROPIC_API_KEY ? { anthropic: env.ANTHROPIC_API_KEY } : {}),
    ...(env.OPENAI_API_KEY ? { openai: env.OPENAI_API_KEY } : {}),
    ...(env.OPENROUTER_API_KEY ? { openrouter: env.OPENROUTER_API_KEY } : {}),
  };
}

/** Os provedores ligados, na ordem do seletor: os que tem chave. */
export function enabledProviders(keys: ProviderKeys): CatalogProvider[] {
  return PROVIDER_ORDER.filter((provider) => keys[provider] !== undefined);
}

/** O modo modelo existe: sem nenhum provedor ligado, as rotas do modo respondem 404. */
export function modelModeEnabled(keys: ProviderKeys): boolean {
  return enabledProviders(keys).length > 0;
}

/** De onde vem a lista de modelos de cada provedor. */
export interface ModelLists {
  models(provider: string): Promise<ModelOption[]>;
}

/**
 * A porta HTTP da lista do OpenRouter: um `fetch` (`globalThis.fetch` serve) que so precisa devolver `ok`, `status` e
 * `json()`. Nos testes entra uma resposta de mentira; o catalogo nunca abre a rede por conta propria.
 */
export type CatalogHttp = (
  url: string,
  init: { signal: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models";
/** A lista do OpenRouter muda devagar: uma consulta por hora basta. Sem resposta, tenta de novo em um minuto. */
const OPENROUTER_TTL_MS = 60 * 60 * 1000;
const OPENROUTER_RETRY_MS = 60 * 1000;
const OPENROUTER_TIMEOUT_MS = 5_000;

interface OpenRouterModel {
  id?: unknown;
  name?: unknown;
  supported_parameters?: unknown;
}

/**
 * A Anthropic e a OpenAI pela lista curada; o OpenRouter pela API publica de modelos dele, filtrada aos que aceitam
 * ferramentas (a chamada estruturada e a do agente as usam), sem as variantes `:batch`, que nao conversam. Em ordem
 * alfabetica do nome. Um provedor que o catalogo nao conhece tem lista vazia.
 */
export class CatalogModelLists implements ModelLists {
  private cached?: { models: ModelOption[]; until: number };
  private loading?: Promise<ModelOption[]>;

  constructor(
    private readonly http: CatalogHttp,
    private readonly clock: () => number = Date.now,
  ) {}

  async models(provider: string): Promise<ModelOption[]> {
    if (provider === "anthropic" || provider === "openai") return curatedModels(provider);
    if (provider !== "openrouter") return [];
    if (this.cached && this.cached.until > this.clock()) return this.cached.models.map((model) => ({ ...model }));
    this.loading ??= this.loadOpenRouter().finally(() => {
      this.loading = undefined;
    });
    return (await this.loading).map((model) => ({ ...model }));
  }

  private async loadOpenRouter(): Promise<ModelOption[]> {
    try {
      const response = await this.http(OPENROUTER_MODELS_URL, { signal: AbortSignal.timeout(OPENROUTER_TIMEOUT_MS) });
      if (!response.ok) throw new Error(`OpenRouter ${response.status}`);
      const payload = (await response.json()) as { data?: OpenRouterModel[] };
      const models = (payload.data ?? [])
        .flatMap((model): ModelOption[] => {
          if (typeof model.id !== "string" || model.id.endsWith(":batch")) return [];
          const parameters = Array.isArray(model.supported_parameters) ? model.supported_parameters : [];
          if (!parameters.includes("tools")) return [];
          return [{ id: model.id, name: typeof model.name === "string" && model.name.trim() ? model.name.trim() : model.id }];
        })
        .sort((left, right) => left.name.localeCompare(right.name, "pt-BR"));
      if (models.length === 0) throw new Error("OpenRouter sem modelos com ferramentas");
      this.cached = { models, until: this.clock() + OPENROUTER_TTL_MS };
      return models;
    } catch {
      const fallback = curatedModels("openrouter");
      this.cached = { models: fallback, until: this.clock() + OPENROUTER_RETRY_MS };
      return fallback;
    }
  }
}

/** `GET /api/requests/model/options`; `undefined` sem nenhum provedor. */
export async function modelOptions(keys: ProviderKeys, lists: ModelLists): Promise<ModelOptions | undefined> {
  const listed = await Promise.all(
    enabledProviders(keys).map(async (id): Promise<ProviderOption | undefined> => {
      const models = await lists.models(id);
      if (models.length === 0) return undefined;
      const preferred = CATALOG[id].defaultModel;
      const defaultModel = models.some((model) => model.id === preferred) ? preferred : (models[0]?.id ?? preferred);
      return { id, name: CATALOG[id].name, defaultModel, models };
    }),
  );
  const providers = listed.filter((provider): provider is ProviderOption => provider !== undefined);
  const first = providers[0];
  if (!first) return undefined;
  return { providers, efforts: [...MODEL_EFFORTS], default: { provider: first.id, model: first.defaultModel, effort: DEFAULT_EFFORT } };
}

/** Por que uma escolha nao vale aqui; `undefined` quando vale. */
export async function selectionProblem(
  selection: ModelChoice,
  keys: ProviderKeys,
  lists: ModelLists,
): Promise<string | undefined> {
  const provider = PROVIDER_ORDER.find((id) => id === selection.provider);
  if (!provider || keys[provider] === undefined) return `O provedor ${selection.provider} não está ligado neste ambiente.`;
  const models = await lists.models(provider);
  if (models.length === 0) return `O provedor ${selection.provider} não está ligado neste ambiente.`;
  if (!models.some((model) => model.id === selection.model)) {
    return `O modelo ${selection.model} não está na lista de ${CATALOG[provider].name}.`;
  }
  return undefined;
}
