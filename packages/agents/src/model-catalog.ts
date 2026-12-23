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

/**
 * Quanto o modelo pensa, do menor ao maior: os niveis do pi, com o `off` dele chamado de "none". Os mesmos de
 * `@repo/contracts`, que este pacote nao importa; um teste da API confere que as duas copias dizem o mesmo.
 */
export const MODEL_EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

export type ModelEffort = (typeof MODEL_EFFORTS)[number];

/** O que o usuario escolheu para uma chamada: o provedor, o id do modelo nele, o esforco e as chaves do Claude local. */
export interface ModelChoice {
  provider: string;
  model: string;
  effort: ModelEffort;
  fast?: boolean;
  ultracode?: boolean;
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

/** Uma empresa que faz modelos, para agrupar as opcoes (spec #509). */
export interface ModelCompany {
  id: string;
  name: string;
  /** Como os provedores que revendem a escrevem antes da `/` no id do modelo. */
  prefixes: readonly string[];
  /** Os provedores que sao a propria empresa: os ids deles vem sem prefixo. */
  providers: readonly string[];
}

/** Na ordem em que o seletor as mostra. Um prefixo que nao esta aqui deixa o modelo no grupo do provedor. */
export const MODEL_COMPANIES: readonly ModelCompany[] = [
  { id: "openai", name: "OpenAI", prefixes: ["openai"], providers: ["openai"] },
  { id: "anthropic", name: "Anthropic", prefixes: ["anthropic"], providers: ["anthropic", "claude_code"] },
  { id: "google", name: "Google", prefixes: ["google"], providers: ["google"] },
  { id: "xai", name: "xAI", prefixes: ["x-ai", "spacexai", "xai"], providers: ["xai"] },
  { id: "deepseek", name: "DeepSeek", prefixes: ["deepseek", "deepseek-ai"], providers: ["deepseek"] },
  { id: "qwen", name: "Qwen", prefixes: ["qwen", "alibaba"], providers: [] },
  { id: "meta", name: "Meta", prefixes: ["meta", "meta-llama", "meta-models"], providers: ["meta"] },
  { id: "moonshotai", name: "Moonshot AI", prefixes: ["moonshotai"], providers: ["moonshotai", "moonshotai-cn"] },
  { id: "mistral", name: "Mistral", prefixes: ["mistralai", "mistral"], providers: ["mistral"] },
  { id: "z-ai", name: "Z.ai", prefixes: ["z-ai", "zai", "zai-org"], providers: [] },
  { id: "minimax", name: "MiniMax", prefixes: ["minimax", "minimaxai"], providers: ["minimax", "minimax-cn"] },
  { id: "nvidia", name: "NVIDIA", prefixes: ["nvidia"], providers: [] },
  { id: "amazon", name: "Amazon", prefixes: ["amazon", "amazon-fmr"], providers: [] },
  { id: "openrouter", name: "OpenRouter", prefixes: ["openrouter"], providers: [] },
  { id: "cohere", name: "Cohere", prefixes: ["cohere", "coherelabs"], providers: [] },
  { id: "ant-ling", name: "Ant Ling", prefixes: ["inclusionai", "ant-ling"], providers: ["ant-ling"] },
  { id: "aion-labs", name: "AionLabs", prefixes: ["aion-labs"], providers: [] },
  { id: "sakana", name: "Sakana", prefixes: ["sakana"], providers: [] },
  { id: "thinkingmachines", name: "Thinking Machines", prefixes: ["thinkingmachines"], providers: [] },
  { id: "xiaomi", name: "Xiaomi", prefixes: ["xiaomi", "xiaomimimo"], providers: ["xiaomi"] },
  { id: "bytedance", name: "ByteDance", prefixes: ["bytedance", "bytedance-seed"], providers: [] },
  { id: "opencode", name: "OpenCode", prefixes: ["opencode"], providers: [] },
  { id: "tencent", name: "Tencent", prefixes: ["tencent"], providers: [] },
  { id: "upstage", name: "Upstage", prefixes: ["upstage"], providers: [] },
  { id: "baidu", name: "Baidu", prefixes: ["baidu"], providers: [] },
  { id: "liquid", name: "LiquidAI", prefixes: ["liquid", "liquidai"], providers: [] },
  { id: "prism-ml", name: "PrismML", prefixes: ["prism-ml"], providers: [] },
  { id: "recursive", name: "Recursive", prefixes: ["recursive", "ricursive-ai"], providers: [] },
  { id: "stepfun", name: "StepFun", prefixes: ["stepfun", "stepfun-ai"], providers: [] },
  { id: "elorian", name: "Elorian", prefixes: ["elorian", "elorian-labs"], providers: [] },
  { id: "fireworks", name: "Fireworks", prefixes: ["fireworks"], providers: [] },
  { id: "ibm", name: "IBM", prefixes: ["ibm", "ibm-granite"], providers: [] },
  { id: "kt", name: "KT", prefixes: ["kt"], providers: [] },
  { id: "meituan", name: "LongCat", prefixes: ["meituan"], providers: [] },
  { id: "motif", name: "Motif", prefixes: ["motif-technologies", "motif"], providers: [] },
  { id: "particle", name: "Particle AI", prefixes: ["particle-ai", "particle"], providers: [] },
  { id: "perceptron", name: "Perceptron", prefixes: ["perceptron"], providers: [] },
  { id: "radixark", name: "RadixArk", prefixes: ["radixark"], providers: [] },
  { id: "reflection", name: "Reflection", prefixes: ["reflection"], providers: [] },
  { id: "reka", name: "Reka", prefixes: ["reka", "rekaai"], providers: [] },
  { id: "relace", name: "Relace", prefixes: ["relace"], providers: [] },
  { id: "scaledown", name: "ScaleDown", prefixes: ["scaledown"], providers: [] },
  { id: "typesafe", name: "TypeSafe", prefixes: ["typesafe", "typesafe-ai"], providers: [] },
];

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

/**
 * O nivel que vale num modelo para o nivel pedido: ele mesmo, senao o maior abaixo dele que o modelo aceita, senao o menor.
 * "none" so sai quando e pedido ou quando e o unico. Lista vazia: o modelo nao tem o que escolher e o pedido fica como veio.
 */
export function effectiveEffort(requested: ModelEffort, accepted: readonly ModelEffort[]): ModelEffort {
  if (accepted.length === 0 || accepted.includes(requested)) return requested;
  const ordered = MODEL_EFFORTS.filter((level) => accepted.includes(level));
  const thinking = ordered.filter((level) => level !== "none");
  const lowest = ordered[0] ?? requested;
  if (requested === "none" || thinking.length === 0) return lowest;
  const rank = MODEL_EFFORTS.indexOf(requested);
  const below = thinking.filter((level) => MODEL_EFFORTS.indexOf(level) < rank);
  return below[below.length - 1] ?? thinking[0] ?? lowest;
}

/** Os niveis de raciocinio do pi na escala do seletor. Um modelo que so tem `off` nao raciocina: nao ha o que escolher. */
export function effortsFromThinkingLevels(levels: readonly string[]): ModelEffort[] {
  const efforts = MODEL_EFFORTS.filter((effort) => levels.includes(effort === "none" ? "off" : effort));
  return efforts.some((effort) => effort !== "none") ? efforts : [];
}

/** O nivel de raciocinio do pi para um esforco do seletor, num modelo que aceita `levels`; `off` nao manda nada. */
export function thinkingLevelFor(effort: ModelEffort, levels: readonly string[]): "off" | Exclude<ModelEffort, "none"> {
  const accepted = effortsFromThinkingLevels(levels);
  if (accepted.length === 0) return "off";
  const chosen = effectiveEffort(effort, accepted);
  return chosen === "none" ? "off" : chosen;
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
