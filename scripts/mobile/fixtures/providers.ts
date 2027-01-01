/**
 * Fixtures da página "Provedores" (spec #509): as respostas de `GET /api/ai/providers` e `GET|PUT /api/ai/default-model`,
 * validadas pelos schemas do contrato, os corpos das recusas como a API os manda (`{ error, code }`) e as regras e os textos do
 * web (`lib/providers`), para o Android dizer o mesmo. Nenhuma chave de verdade aparece aqui: a API nunca a devolve.
 */
import "../css-stub";
import {
  currentModel, type KeyWay, modelName, pendingCheck, rowBadges, type Service, searchServices, pageTools, serviceList, serviceNews,
  wayStatus,
} from "@/lib/providers/services";
import { PROVIDERS_TEXTS } from "@/lib/providers/texts";
import type { FreeUsageDto, ModelCompanyDto, ModelSelection } from "../../../packages/contracts/src";
import type { DefaultModelDto, ProviderDto } from "../../../packages/contracts/src/providers";
import { defaultModelSchema, providersSchema, routerModelSchema } from "../../../packages/contracts/src/schemas";
import { VAULT_KEY_NAMES, type VaultEntryDto, type VaultKeyDto } from "../../../packages/contracts/src/vault";
import { customApiRow } from "./custom-apis";

const SAVED_AT = "2026-12-21T12:00:00.000Z";
const SAVED_LATER = "2026-12-21T12:05:00.000Z";
const CHECKED_AT = "2026-12-21T12:00:03.000Z";

const key = (status: VaultKeyDto["status"], lastFour: string | null = "a1b2", checkFailed = false, savedAt = SAVED_AT): VaultKeyDto => ({
  lastFour,
  status,
  checkFailed,
  savedAt,
  checkedAt: status === "checking" ? null : CHECKED_AT,
});

type Effort = ModelSelection["effort"];
const STEPS: Effort[] = ["low", "medium", "high", "max"];

const provider = (patch: Partial<ProviderDto> & Pick<ProviderDto, "id" | "name">): ProviderDto => ({
  defaultModel: "",
  models: [],
  connected: false,
  current: null,
  candidate: null,
  ...patch,
});

const one = (id: string, name: string, model: string, modelLabel: string, efforts: Effort[], patch: Partial<ProviderDto> = {}) =>
  provider({ id, name, defaultModel: model, models: [{ id: model, name: modelLabel, efforts }], ...patch });

const OPENROUTER = provider({
  id: "openrouter",
  name: "OpenRouter",
  defaultModel: "google/gemini-4-neon",
  models: [
    { id: "google/gemini-4-neon", name: "Gemini 4 Neon", efforts: [...STEPS] },
    { id: "deepseek/v5-flash", name: "DeepSeek V5 Flash", efforts: [] },
    { id: "qwen/qwen-5", name: "Qwen 5", efforts: ["none", "high"] },
  ],
  connected: true,
  current: key("valid", "or01"),
});
const OPENAI = one("openai", "OpenAI", "gpt-6.2-sol", "GPT 6.2 Sol", ["low", "medium", "high"], {
  connected: true, current: key("valid", "oa03"), candidate: key("checking", "oa04"),
});
const ANTHROPIC = one("anthropic", "Anthropic", "claude-opus-5-5", "Claude Opus 5.5", [...STEPS], { current: key("rejected", "an02") });
const GROQ = one("groq", "Groq", "llama-5-turbo", "Llama 5 Turbo", []);
const MISTRAL = one("mistral", "Mistral", "mistral-large-4", "Mistral Large 4", [], { candidate: key("rejected", "mi05") });
const CEREBRAS = one("cerebras", "Cerebras", "qwen-5", "Qwen 5", [], {
  connected: true, current: key("valid", null), candidate: key("checking", "ce07", true),
});

const catalog = (providers: ProviderDto[], flags: { published?: boolean; ready?: boolean } = {}) =>
  providersSchema.parse({ published: flags.published ?? true, ready: flags.ready ?? true, providers });

const replace = (providers: ProviderDto[], id: string, patch: Partial<ProviderDto>) =>
  providers.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry));

/** Uma situação de cada: válida, troca em andamento, recusada, nova recusada sem chave em vigor, sem chave e sem resposta. */
const MIXED = [ANTHROPIC, CEREBRAS, GROQ, MISTRAL, OPENAI, OPENROUTER];
const NO_KEYS = MIXED.map((entry) => ({ ...entry, connected: false, current: null, candidate: null }));

/** Os sugeridos (Google, xAI) e o OpenCode com as duas vias, com o plano ligado. */
const FULL = [
  ...MIXED,
  one("deepseek", "DeepSeek", "deepseek-v5", "DeepSeek V5", []),
  one("google", "Google", "gemini-4", "Gemini 4", [...STEPS]),
  one("opencode", "OpenCode Zen", "kimi-k3", "Kimi K3", []),
  one("opencode-go", "OpenCode Go", "glm-6", "GLM 6", [], { connected: true, current: key("valid", "go09") }),
  one("together", "Together", "llama-5", "Llama 5", []),
  one("xai", "xAI", "grok-5", "Grok 5", ["low", "high"]),
];
/** Um computador da pessoa entre os provedores (ADR 0107): a página não o lista como serviço, e o cartão do padrão o nomeia. */
const MACHINE = "machine-00000000-0000-4000-8000-000000000001";
const ON_COMPUTER = one(MACHINE, "mesa-linux", "bonsai-2-9b", "Bonsai 2 9B", ["none", "medium"], { connected: true });

const PLAN_REFUSED = replace(FULL, "opencode-go", { connected: false, current: key("rejected", "go09") });
const PLAN_CHECKING = replace(FULL, "opencode-go", { connected: false, current: null, candidate: key("checking", "go10") });
const PLAN_EMPTY = replace(FULL, "opencode-go", { connected: false, current: null });

const CATALOGS: [string, ProviderDto[]][] = [
  ["mixed", MIXED],
  ["no-keys", NO_KEYS],
  ["full", FULL],
  ["plan-refused", PLAN_REFUSED],
  ["plan-checking", PLAN_CHECKING],
  ["plan-empty", PLAN_EMPTY],
  ["only-plan", [FULL.find((entry) => entry.id === "opencode-go") as ProviderDto]],
  ["empty", []],
  ["computer", [...MIXED, ON_COMPUTER]],
  /** Uma API personalizada (ADR 0098), sem chave e com a chave aceita. */
  ["custom", [customApiRow(), ...MIXED]],
  ["custom-connected", [customApiRow({ connected: true, current: key("valid", "cu11") }), ...MIXED]],
];

const asDto = (entries: ProviderDto[]) => providersSchema.parse({ published: true, ready: true, providers: entries }).providers;

const serviceRow = (service: Service) => ({
  id: service.id,
  name: service.name,
  of: service.of,
  who: service.who,
  by: service.by,
  api: service.api?.id ?? null,
  plan: service.plan?.id ?? null,
  local: service.local,
  connected: service.connected,
  tool: Boolean(service.tool),
  custom: Boolean(service.custom),
});

/** A lista do vault como a página a lê: as ferramentas entram no catálogo; as chaves dos provedores vêm do catálogo. */
const VAULT: VaultEntryDto[] = VAULT_KEY_NAMES.map((name) => ({
  name,
  current: name === "exa" ? key("valid", "ex06") : name === "openai" ? key("valid", "oa03") : null,
  candidate: name === "composio" ? key("rejected", "co05") : null,
}));

/** Os serviços com um programa local pronto num computador ligado (`servicesWithLocalProgram`): nenhum, um e dois. */
const LOCALS: string[][] = [[], ["anthropic"], ["opencode", "openai"]];

const SERVICE_CASES = CATALOGS.flatMap(([name, providers]) => LOCALS.map((locals) => ({ name, providers, locals })));

const QUERIES = [
  "", "  ", "a", "an", "OPEN", "open", "go", "go zen", "plano", "zen plano", "grok", "claude", "local", "claude local", "(local)",
  "o", "ope go", "médio", "g", "t", "xai", "inexistente", "  openai  ", "deep", "seek",
];

const CURRENT: (VaultKeyDto | null)[] = [
  null, key("valid"), key("valid", null), key("checking"), key("checking", "a1b2", true), key("rejected"),
];
const CANDIDATE: (VaultKeyDto | null)[] = [
  null, key("checking", "n3w0"), key("checking", "n3w0", true), key("rejected", "n3w0"), key("valid", "n3w0"),
];

const current = (value: VaultKeyDto | null, candidate: VaultKeyDto | null = null) => [
  provider({ id: "openai", name: "OpenAI", current: value, candidate }),
];

/** Cada mudança de situação que a página anuncia, e as que ela cala. */
const NEWS: [ProviderDto[], ProviderDto[]][] = [
  [current(null, key("checking")), current(null, key("rejected"))],
  [current(key("valid", "old1"), key("checking")), current(key("valid", "old1"), key("rejected"))],
  [current(null, key("rejected")), current(null, key("valid"))],
  [current(null, key("checking")), current(null, key("checking", "a1b2", true))],
  [current(null, key("checking")), current(key("valid"))],
  [current(null, key("checking", null)), current(key("valid", null))],
  [current(key("valid", "old1"), key("checking")), current(key("valid"))],
  [current(key("valid"), key("checking")), current(key("valid", "a1b2", false, SAVED_LATER))],
  [current(key("valid")), current(key("rejected"))],
  [current(key("rejected")), current(key("valid"))],
  [current(key("valid")), current(key("checking"))],
  [current(key("valid")), current(key("valid"))],
  [current(key("valid")), current(key("valid"), key("checking", "n3w0"))],
  [[], current(key("valid"))],
  [PLAN_CHECKING, FULL],
  [MIXED, replace(MIXED, "openai", { current: key("valid", "oa04"), candidate: null })],
];

const COMPANIES: ModelCompanyDto[] = [
  {
    id: "anthropic",
    name: "Anthropic",
    models: [{
      id: "anthropic/claude-opus-5.5",
      name: "Claude Opus 5.5 (empresa)",
      connections: [{ provider: "anthropic", name: "Anthropic", model: "claude-opus-5-5", efforts: [...STEPS], fast: false, ultracode: false }],
    }],
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    models: [{
      id: "free/modelo-gratis",
      name: "DeepSeek Flash Latest",
      connections: [{ provider: "free", name: "Grátis", model: "modelo-gratis", efforts: [], fast: false, ultracode: false }],
    }],
  },
];

const choice = (provider: string, model: string, effort: string) => ({ provider, model, effort });
const defaultModel = (selection: ReturnType<typeof choice> | null, status: string) =>
  defaultModelSchema.parse({ default: selection, status });

const DEFAULT_STATES: [string, DefaultModelDto][] = [
  ["unset", defaultModel(null, "unset")],
  ["ready", defaultModel(choice("openrouter", "google/gemini-4-neon", "medium"), "ready")],
  ["ready-no-effort", defaultModel(choice("openrouter", "deepseek/v5-flash", "medium"), "ready")],
  ["ready-high", defaultModel(choice("openai", "gpt-6.2-sol", "max"), "ready")],
  ["ready-think-on", defaultModel(choice("openrouter", "qwen/qwen-5", "medium"), "ready")],
  ["ready-think-off", defaultModel(choice("openrouter", "qwen/qwen-5", "none"), "ready")],
  ["ready-plan", defaultModel(choice("opencode-go", "glm-6", "medium"), "ready")],
  ["ready-zen", defaultModel(choice("opencode", "kimi-k3", "medium"), "ready")],
  ["ready-other", defaultModel(choice("together", "llama-5", "medium"), "ready")],
  ["ready-company", defaultModel(choice("anthropic", "claude-opus-5-5", "high"), "ready")],
  ["missing-key", defaultModel(choice("anthropic", "claude-opus-5-5", "high"), "missing_key")],
  ["missing-key-gone", defaultModel(choice("sumiu", "modelo-x", "low"), "missing_key")],
  ["retired", defaultModel(choice("groq", "velho", "low"), "retired")],
  ["retired-provider", defaultModel(choice("sumiu", "modelo-x", "low"), "retired")],
  ["ready-computer", defaultModel(choice(MACHINE, "bonsai-2-9b", "medium"), "ready")],
  ["ready-computer-gone", defaultModel(choice("machine-00000000-0000-4000-8000-000000000009", "bonsai-2-9b", "none"), "ready")],
];

/** Os estados que os testes de tela servem como resposta do `GET`; os demais só existem nos casos das regras. */
const SERVED_STATES = ["unset", "missing-key", "retired"];

const limited = (used: number, limit = 20): FreeUsageDto => ({ status: "limited", model: "modelo-gratis", used, limit, remaining: Math.max(0, limit - used) });
const FREE: [string, FreeUsageDto | null][] = [
  ["unread", null],
  ["off", { status: "off" }],
  ["some", limited(3)],
  ["spent", limited(20)],
  ["unlimited", { status: "unlimited", model: "modelo-gratis" }],
];

const cases = <Args extends unknown[]>(run: (...args: Args) => unknown, inputs: Args[]) =>
  inputs.map((args) => ({ args, result: run(...args) }));

/** `note` é um nome que o app não usa em código: a segunda linha do cartão vai como `detail`. */
const card = (result: ReturnType<typeof currentModel>) => {
  if (!result) return null;
  if (result.kind === "warning") return result;
  return { kind: result.kind, name: result.name, detail: result.note };
};

function texts() {
  // O do visitante só leitura fica de fora: o app não o tem (ADR 0027).
  const { visitor: _visitor, ...rest } = PROVIDERS_TEXTS;
  const samples: Record<string, readonly (readonly unknown[])[]> = {
    freeLeft: [[1, 20], [17, 20], [0, 20]],
    freeSpent: [[20]],
    noKeyTitle: [["Claude"]],
    noKeyText: [["da Anthropic"]],
    retiredTitle: [["Velho"]],
    modelSaved: [["GPT 6.2 Sol", "OpenAI"]],
    planEndsWith: [["a1b2"]],
    keyEndsWith: [["a1b2"]],
    checkingNew: [["Termina em a1b2"]],
    keyField: [["da Anthropic"]],
    newKeyField: [["da Anthropic"]],
    saveLabel: [["da Anthropic"]],
    toolHelp: [["a Exa"]],
    keyHelp: [["a Anthropic"]],
    rateLimited: [["30 minutos"]],
    linked: [["Groq"]],
    refusedNews: [["Groq"]],
    noAnswerNews: [["Groq"]],
    removeLabel: [["da Groq"]],
    removeQuestion: [["da Groq"]],
    removed: [["da Groq"]],
  };
  return Object.fromEntries(
    Object.entries(rest).map(([name, value]) => {
      if (typeof value !== "function") return [name, value];
      const run = value as (...args: unknown[]) => string;
      const inputs = samples[name];
      if (!inputs) throw new Error(`Falta um exemplo para o texto "${name}" de Provedores.`);
      return [name, inputs.map((args) => ({ args, result: run(...args) }))];
    }),
  );
}

const SETTLED = replace(MIXED, "openai", { current: key("valid", "oa04", false, SAVED_LATER), candidate: null });

export function providersFixtures() {
  return {
    "providers-mixed": catalog(MIXED),
    "providers-mixed-settled": catalog(SETTLED),
    "providers-mixed-swap-rejected": catalog(replace(MIXED, "openai", { candidate: key("rejected", "oa04") })),
    "providers-none-connected": catalog(NO_KEYS),
    "providers-unpublished": catalog([], { published: false }),
    "providers-not-ready": catalog(MIXED, { ready: false }),
    /** A lista logo depois de a pessoa salvar a primeira chave do Groq: a nova ainda confere; e depois de aceita ou recusada. */
    "providers-groq-checking": catalog(replace(MIXED, "groq", { candidate: key("checking", "z9z9") })),
    "providers-groq-connected": catalog(replace(MIXED, "groq", { connected: true, current: key("valid", "z9z9") })),
    "providers-groq-rejected": catalog(replace(MIXED, "groq", { candidate: key("rejected", "z9z9") })),
    "providers-groq-removed": catalog(replace(MIXED, "openrouter", { connected: false, current: null })),
    ...Object.fromEntries(DEFAULT_STATES.filter(([name]) => SERVED_STATES.includes(name)).map(([name, value]) => [`default-model-${name}`, value])),
    /** O que o `PUT` devolve depois de gravar. */
    "default-model-saved": defaultModel(choice("openrouter", "google/gemini-4-neon", "high"), "ready"),
    "router-model-saved": routerModelSchema.parse({ model: { provider: "openrouter", model: "deepseek/v5-flash" }, status: "ready", providers: ["openrouter"] }),
    "providers-refusal-model-key-missing": { error: "Falta a chave deste provedor.", code: "model_key_missing" },
    "providers-refusal-model-key-refused": { error: "O provedor recusou a chave.", code: "model_key_refused" },
    "providers-refusal-model-retired": { error: "Este modelo saiu do catálogo.", code: "model_retired" },
    "models-texts": texts(),
    "models-rules": {
      services: SERVICE_CASES.map(({ name, providers, locals }) => ({
        name,
        locals,
        providers: asDto(providers),
        result: serviceList(asDto(providers), locals).map(serviceRow),
        badges: serviceList(asDto(providers), locals).map((service) =>
          rowBadges(service).map((badge) => ({
            text: badge.text, icon: badge.icon ?? null, mono: Boolean(badge.mono), alert: Boolean(badge.alert),
          }))),
      })),
      search: [MIXED, FULL, NO_KEYS].flatMap((providers) => LOCALS.map((locals) => ({
        providers: asDto(providers),
        locals,
        queries: QUERIES.map((query) => ({
          query,
          result: searchServices(serviceList(asDto(providers), locals), query).map((service) => service.id),
        })),
      }))),
      tools: {
        vault: VAULT,
        services: serviceList([...asDto(MIXED), ...pageTools(VAULT)], []).map(serviceRow),
        badges: serviceList([...asDto(MIXED), ...pageTools(VAULT)], []).map((service) => rowBadges(service).map((badge) => badge.text)),
      },
      wayStatus: ([["key", false], ["plan", false], ["key", true]] as [KeyWay, boolean][]).flatMap(([way, tool]) => CURRENT.flatMap((inUse) => CANDIDATE.map((candidate) => {
        const entry = provider({ id: "openai", name: "OpenAI", current: inUse, candidate });
        return { way, tool, provider: entry, result: wayStatus(way, entry, tool) };
      }))).concat(CURRENT.flatMap((inUse) => CANDIDATE.map((candidate) => {
        const entry = customApiRow({ current: inUse, candidate });
        return { way: "key" as KeyWay, tool: false, provider: entry, result: wayStatus("key", entry) };
      }))),
      pending: CURRENT.flatMap((inUse) => CANDIDATE.map((candidate) => ({
        providers: current(inUse, candidate),
        result: pendingCheck(current(inUse, candidate)),
      }))),
      news: NEWS.map(([previous, next]) => ({
        previous: asDto(previous),
        next: asDto(next),
        result: serviceNews(serviceList(asDto(previous), []), serviceList(asDto(next), [])),
      })),
      /** O catálogo e as empresas dos casos de `currentModel` e `modelName`, uma vez só para a fixture não inchar. */
      catalog: asDto([...FULL, ON_COMPUTER]),
      companies: COMPANIES,
      currentModel: DEFAULT_STATES.flatMap(([name, chosen]) => FREE.flatMap(([freeName, free]) => [false, true].map((named) => ({
        name: `${name}, ${freeName}${named ? ", com as empresas" : ""}`,
        chosen,
        free,
        named,
        result: card(currentModel(chosen, asDto([...FULL, ON_COMPUTER]), free, named ? COMPANIES : [])),
      })))),
      modelName: cases(
        (provider: string, model: string) => modelName({ provider, model }, asDto([...FULL, ON_COMPUTER]), COMPANIES),
        [["anthropic", "claude-opus-5-5"], ["openrouter", "deepseek/v5-flash"], ["openrouter", "sumiu"], ["sumiu", "modelo-x"]],
      ),
    },
  };
}
