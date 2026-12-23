/**
 * Fixtures da tela "Provedores" (#484): as respostas de `GET /api/ai/providers`, `GET|PUT /api/ai/default-model` e
 * `GET|PUT|DELETE /api/ai/router-model`, validadas pelos schemas do contrato, os corpos das recusas como a API os manda
 * (`{ error, code }`) e os textos e as funcoes da tela do web (`lib/providers`), para o Android dizer o mesmo. Nenhuma chave
 * de verdade aparece aqui: a API nunca devolve a chave.
 */
import { defaultModelSchema, providersSchema, routerModelSchema } from "../../../packages/contracts/src/schemas";
import type { ProviderDto } from "../../../packages/contracts/src/providers";
import type { VaultKeyDto } from "../../../packages/contracts/src/vault";
import {
  defaultModelBadge,
  defaultModelStatusTone,
  defaultSaveProblemText,
  defaultStatusText,
  filterProviders,
  modelDisplayNames,
  preferredEffort,
  providerKeyProblem,
  providerPending,
  providerStatusAnnouncements,
  PROVIDERS_POLL_INTERVAL_MS,
  routerModelBadge,
  routerModelStatusTone,
  routerSaveProblemText,
  routerStatusText,
  usableModels,
} from "@/lib/providers/labels";
import { PROVIDERS_TEXTS } from "@/lib/providers/texts";

const SAVED_AT = "2026-12-21T12:00:00.000Z";
const CHECKED_AT = "2026-12-21T12:00:03.000Z";

const key = (status: VaultKeyDto["status"], lastFour: string | null = "a1b2", checkFailed = false): VaultKeyDto => ({
  lastFour,
  status,
  checkFailed,
  savedAt: SAVED_AT,
  checkedAt: status === "checking" ? null : CHECKED_AT,
});

const THINKING = ["low", "medium", "high", "max"] as const;

const provider = (patch: Partial<ProviderDto> & Pick<ProviderDto, "id" | "name">): ProviderDto => ({
  defaultModel: "",
  models: [],
  connected: false,
  current: null,
  candidate: null,
  ...patch,
});

const OPENROUTER = provider({
  id: "openrouter",
  name: "OpenRouter",
  defaultModel: "google/gemini-4-neon",
  models: [
    { id: "google/gemini-4-neon", name: "Gemini 4 Neon", efforts: [...THINKING] },
    { id: "deepseek/v5-flash", name: "DeepSeek V5 Flash", efforts: [] },
  ],
  connected: true,
  current: key("valid", "or01"),
});
const OPENAI = provider({
  id: "openai",
  name: "OpenAI",
  defaultModel: "gpt-6.2-sol",
  models: [{ id: "gpt-6.2-sol", name: "GPT 6.2 Sol", efforts: ["low", "medium", "high"] }],
  connected: true,
  current: key("valid", "oa03"),
  candidate: key("checking", "oa04"),
});
const ANTHROPIC = provider({
  id: "anthropic",
  name: "Anthropic",
  defaultModel: "claude-opus-5-5",
  models: [{ id: "claude-opus-5-5", name: "Claude Opus 5.5", efforts: [...THINKING] }],
  current: key("rejected", "an02"),
});
const GROQ = provider({
  id: "groq",
  name: "Groq",
  defaultModel: "llama-5-turbo",
  models: [{ id: "llama-5-turbo", name: "Llama 5 Turbo", efforts: [] }],
});
const MISTRAL = provider({
  id: "mistral",
  name: "Mistral",
  defaultModel: "mistral-large-4",
  models: [{ id: "mistral-large-4", name: "Mistral Large 4", efforts: [] }],
  candidate: key("rejected", "mi05"),
});
const EXA_LIKE = provider({
  id: "cerebras",
  name: "Cerebras",
  defaultModel: "qwen-5",
  models: [{ id: "qwen-5", name: "Qwen 5", efforts: [] }],
  current: key("valid", null),
  connected: true,
  candidate: key("checking", "ce07", true),
});

const catalog = (providers: ProviderDto[], flags: { published?: boolean; ready?: boolean } = {}) =>
  providersSchema.parse({ published: flags.published ?? true, ready: flags.ready ?? true, providers });

/** Uma situacao de cada: valida, troca em andamento, recusada, nova recusada sem chave em vigor, sem chave e sem resposta. */
const MIXED = [ANTHROPIC, EXA_LIKE, GROQ, MISTRAL, OPENAI, OPENROUTER];
const SETTLED = MIXED.map((entry) =>
  entry.id === "openai" ? provider({ ...OPENAI, current: key("valid", "oa04"), candidate: null }) : entry,
);
const SWAP_REJECTED = MIXED.map((entry) =>
  entry.id === "openai" ? provider({ ...OPENAI, candidate: key("rejected", "oa04") }) : entry,
);
const DISCONNECTED = MIXED.map((entry) =>
  entry.id === "openrouter" ? provider({ ...OPENROUTER, connected: false, current: null }) : entry,
);

const choice = (provider: string, model: string, effort: string) => ({ provider, model, effort });
const defaultModel = (selection: ReturnType<typeof choice> | null, status: string) =>
  defaultModelSchema.parse({ default: selection, status });
const routerModel = (selection: { provider: string; model: string } | null, status: string) =>
  routerModelSchema.parse({ model: selection, status, providers: ["openrouter"] });

const routerChoice = { provider: "openrouter", model: "deepseek/v5-flash" };

/** Os textos sem argumento. `visitor` fica de fora: o app nao tem o visitante so leitura (ADR 0027). */
const plainTexts = Object.fromEntries(
  Object.entries(PROVIDERS_TEXTS).filter(([name, value]) => typeof value === "string" && name !== "visitor"),
);

const cases = <Args extends unknown[]>(run: (...args: Args) => unknown, inputs: Args[]) =>
  inputs.map((args) => ({ args, result: run(...args) }));

const asDto = (entries: ProviderDto[]) => providersSchema.parse({ published: true, ready: true, providers: entries }).providers;

const QUERIES = ["", "  ", "open", "OPENAI", "gemini", "neon flash", "claude", "inexistente", "médio", "llama turbo"];

const usableCases = cases(
  (entries: ProviderDto[], allowed: string[] | null) =>
    usableModels(entries, allowed ?? undefined).map((model) => `${model.provider}::${model.model}::${model.efforts.join(",")}`),
  [
    [asDto(MIXED), null],
    [asDto(MIXED), ["openrouter"]],
    [asDto(MIXED), []],
    [asDto(MIXED), ["groq"]],
    [asDto(DISCONNECTED), ["openrouter"]],
    [asDto([]), null],
  ],
);

const KEY_CASES: [string, string][] = [
  ["", "OpenAI"],
  ["   ", "OpenAI"],
  ["curta", "OpenAI"],
  ["a".repeat(7), "OpenAI"],
  ["a".repeat(8), "OpenAI"],
  ["  sk-or-v1-0123456789abcdef  \n", "OpenRouter"],
  ["a".repeat(4096), "OpenAI"],
  ["a".repeat(4097), "OpenAI"],
  ["chave com espaço", "OpenAI"],
  ["chavé-acentuada-1234", "OpenAI"],
  ["chave\u00a0com-espaco-duro", "OpenAI"],
];

const CODES = ["model_key_missing", "model_key_refused", "model_retired", "invalid_input", "model_privacy_unsupported", null, "outro"];

const current = (value: VaultKeyDto | null, candidate: VaultKeyDto | null = null) => [
  provider({ id: "openai", name: "OpenAI", current: value, candidate }),
];

/** Cada mudanca de situacao que a tela do web anuncia, e as que ela cala. */
const ANNOUNCEMENTS: [ProviderDto[], ProviderDto[]][] = [
  [current(null, key("checking")), current(null, key("rejected"))],
  [current(key("valid", "old1"), key("checking")), current(key("valid", "old1"), key("rejected"))],
  [current(null, key("rejected")), current(null, key("valid"))],
  [current(null, key("checking")), current(null, key("checking", "a1b2", true))],
  [current(null, key("checking")), current(key("valid"))],
  [current(null, key("checking", null)), current(key("valid", null))],
  [current(key("valid", "old1"), key("checking")), current(key("valid"))],
  [current(key("valid")), current(key("rejected"))],
  [current(key("rejected")), current(key("valid"))],
  [current(key("valid")), current(key("checking"))],
  [current(key("valid")), current(key("valid"))],
  [[], current(key("valid"))],
];

const DEFAULT_STATES: [string, ReturnType<typeof defaultModel>][] = [
  ["unset", defaultModel(null, "unset")],
  ["ready", defaultModel(choice("openrouter", "google/gemini-4-neon", "medium"), "ready")],
  ["ready-no-effort", defaultModel(choice("openrouter", "deepseek/v5-flash", "medium"), "ready")],
  ["ready-high", defaultModel(choice("openai", "gpt-6.2-sol", "high"), "ready")],
  ["missing-key", defaultModel(choice("anthropic", "claude-opus-5-5", "high"), "missing_key")],
  ["retired", defaultModel(choice("groq", "velho", "low"), "retired")],
  ["retired-provider", defaultModel(choice("sumiu", "modelo-x", "low"), "retired")],
];

const ROUTER_STATES: [string, ReturnType<typeof routerModel>][] = [
  ["app", routerModel(null, "app")],
  ["ready", routerModel(routerChoice, "ready")],
  ["missing-key", routerModel(routerChoice, "missing_key")],
  ["refused", routerModel(routerChoice, "refused")],
  ["retired", routerModel({ provider: "openrouter", model: "sumiu" }, "retired")],
];

const STATUSES = ["unset", "ready", "missing_key", "retired"] as const;
const ROUTER_STATUSES = ["app", "ready", "missing_key", "refused", "retired"] as const;

export function providersFixtures() {
  return {
    "providers-mixed": catalog(MIXED),
    "providers-mixed-settled": catalog(SETTLED),
    "providers-mixed-swap-rejected": catalog(SWAP_REJECTED),
    "providers-disconnected": catalog(DISCONNECTED),
    "providers-empty": catalog([]),
    "providers-unpublished": catalog([], { published: false }),
    "providers-not-ready": catalog(MIXED, { ready: false }),
    "providers-none-connected": catalog([GROQ, MISTRAL, provider({ ...OPENROUTER, connected: false, current: null })]),
    /** A lista logo depois de a pessoa salvar a primeira chave do Groq: a nova ainda confere. */
    "providers-groq-checking": catalog(MIXED.map((entry) => (entry.id === "groq" ? provider({ ...GROQ, candidate: key("checking", "z9z9") }) : entry))),
    ...Object.fromEntries(DEFAULT_STATES.map(([name, value]) => [`default-model-${name}`, value])),
    /** O que o `PUT` devolve depois de gravar. */
    "default-model-saved": defaultModel(choice("openrouter", "google/gemini-4-neon", "high"), "ready"),
    "default-model-saved-other": defaultModel(choice("openai", "gpt-6.2-sol", "low"), "ready"),
    ...Object.fromEntries(ROUTER_STATES.map(([name, value]) => [`router-model-${name}`, value])),
    "router-model-saved": routerModel(routerChoice, "ready"),
    "router-model-saved-gemini": routerModel({ provider: "openrouter", model: "google/gemini-4-neon" }, "ready"),
    "providers-refusal-model-key-missing": { error: "Falta a chave deste provedor.", code: "model_key_missing" },
    "providers-refusal-model-key-refused": { error: "O provedor recusou a chave.", code: "model_key_refused" },
    "providers-refusal-model-retired": { error: "Este modelo saiu do catálogo.", code: "model_retired" },
    "providers-refusal-invalid-effort": { error: "O modelo não tem este nível de esforço.", code: "invalid_input" },
    "providers-refusal-privacy": { error: "Este provedor não garante a privacidade.", code: "model_privacy_unsupported" },
    "providers-texts": {
      plain: plainTexts,
      pollMs: PROVIDERS_POLL_INTERVAL_MS,
      noResults: cases(PROVIDERS_TEXTS.noResults, [["xyz"], ["gemini"]]),
      lastFour: cases(PROVIDERS_TEXTS.lastFour, [["a1b2"]]),
      currentLine: cases(PROVIDERS_TEXTS.currentLine, [["Válida"]]),
      candidateLine: cases(PROVIDERS_TEXTS.candidateLine, [
        ["termina em a1b2", "Conferindo…"],
        [null, "Recusada"],
      ]),
      formLabel: cases(PROVIDERS_TEXTS.formLabel, [["OpenAI"]]),
      keyField: cases(PROVIDERS_TEXTS.keyField, [["OpenAI"]]),
      keyRequired: cases(PROVIDERS_TEXTS.keyRequired, [["OpenAI"]]),
      saveLabel: cases(PROVIDERS_TEXTS.saveLabel, [
        ["OpenAI", false],
        ["OpenAI", true],
      ]),
      rateLimited: cases(PROVIDERS_TEXTS.rateLimited, [["30 minutos"]]),
      savedAnnouncement: cases(PROVIDERS_TEXTS.savedAnnouncement, [
        ["OpenAI", false],
        ["OpenAI", true],
      ]),
      deleteLabel: cases(PROVIDERS_TEXTS.deleteLabel, [["OpenAI"]]),
      deleteConfirmation: cases(PROVIDERS_TEXTS.deleteConfirmation, [["OpenAI"]]),
      deleted: cases(PROVIDERS_TEXTS.deleted, [["OpenAI"]]),
      defaultReady: cases(PROVIDERS_TEXTS.defaultReady, [
        ["GPT 6.2 Sol", "OpenAI", "Médio"],
        ["Llama", "Groq", null],
      ]),
      defaultMissingKey: cases(PROVIDERS_TEXTS.defaultMissingKey, [["Claude", "Anthropic"]]),
      defaultRetired: cases(PROVIDERS_TEXTS.defaultRetired, [["Velho", "Groq"]]),
      defaultSaved: cases(PROVIDERS_TEXTS.defaultSaved, [["GPT 6.2 Sol", "OpenAI"]]),
      routerReady: cases(PROVIDERS_TEXTS.routerReady, [["DeepSeek", "OpenRouter"]]),
      routerMissingKey: cases(PROVIDERS_TEXTS.routerMissingKey, [["OpenRouter"]]),
      routerRefused: cases(PROVIDERS_TEXTS.routerRefused, [["OpenRouter"]]),
      routerRetired: cases(PROVIDERS_TEXTS.routerRetired, [["DeepSeek", "OpenRouter"]]),
      routerSaved: cases(PROVIDERS_TEXTS.routerSaved, [["DeepSeek"]]),
    },
    "providers-labels": {
      filter: cases(
        (entries: ProviderDto[], query: string) => filterProviders(entries, query).map((entry) => entry.id),
        QUERIES.map((query) => [asDto(MIXED), query] as [ProviderDto[], string]),
      ),
      usable: usableCases,
      displayNames: cases(
        (entries: ProviderDto[], selection: { provider: string; model: string }) => {
          const names = modelDisplayNames(entries, selection);
          return `${names.providerName}|${names.modelName}`;
        },
        [
          [asDto(MIXED), { provider: "openrouter", model: "deepseek/v5-flash" }],
          [asDto(MIXED), { provider: "openrouter", model: "sumiu" }],
          [asDto(MIXED), { provider: "sumiu", model: "modelo-x" }],
        ],
      ),
      preferredEffort: cases(preferredEffort, [
        [["low", "medium", "high"], "high"],
        [["low", "medium", "high"], "max"],
        [["low", "medium", "high"], undefined],
        [["low", "high"], undefined],
        [["max", "high"], undefined],
        [["none", "low"], "minimal"],
        [["minimal", "low", "medium", "high", "xhigh", "max"], "xhigh"],
        [["none", "minimal", "low"], "none"],
        [[], undefined],
      ] as Parameters<typeof preferredEffort>[]),
      pending: cases(providerPending, [
        [provider({ id: "a", name: "A" })],
        [provider({ id: "a", name: "A", current: key("valid") })],
        [provider({ id: "a", name: "A", current: key("checking") })],
        [provider({ id: "a", name: "A", current: key("checking", "a1b2", true) })],
        [provider({ id: "a", name: "A", current: key("valid"), candidate: key("checking") })],
        [provider({ id: "a", name: "A", current: key("valid"), candidate: key("rejected") })],
      ]),
      announcements: cases(providerStatusAnnouncements, ANNOUNCEMENTS),
      keyProblem: cases(providerKeyProblem, KEY_CASES).map((entry) => ({ ...entry, result: entry.result ?? null })),
      defaultBadge: cases(defaultModelBadge, STATUSES.map((status) => [status] as [typeof status])),
      defaultTone: cases(defaultModelStatusTone, STATUSES.map((status) => [status] as [typeof status])),
      routerBadge: cases(routerModelBadge, ROUTER_STATUSES.map((status) => [status] as [typeof status])),
      routerTone: cases(routerModelStatusTone, ROUTER_STATUSES.map((status) => [status] as [typeof status])),
      defaultStatusText: cases(
        defaultStatusText,
        DEFAULT_STATES.map(([, value]) => [value, asDto(MIXED)] as Parameters<typeof defaultStatusText>),
      ),
      routerStatusText: cases(
        routerStatusText,
        ROUTER_STATES.map(([, value]) => [value, asDto(MIXED)] as Parameters<typeof routerStatusText>),
      ),
      defaultSaveProblem: cases(defaultSaveProblemText, CODES.map((code) => [code ?? undefined] as [string | undefined])),
      routerSaveProblem: cases(routerSaveProblemText, CODES.map((code) => [code ?? undefined] as [string | undefined])),
    },
  };
}
