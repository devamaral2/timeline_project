import type { ProviderDto, RouterModelDto } from "@repo/contracts/providers";
import type { VaultKeyDto } from "@repo/contracts/vault";
import { expect, test } from "vitest";
import {
  defaultModelBadge,
  defaultModelStatusTone,
  defaultSaveProblemText,
  defaultStatusText,
  effortOptions,
  filterProviders,
  modelDisplayNames,
  parseProviderModelKey,
  preferredEffort,
  providerKeyProblem,
  providerModelKey,
  providerPending,
  providerStatusAnnouncements,
  PROVIDERS_POLL_INTERVAL_MS,
  routerModelBadge,
  routerModelStatusTone,
  routerSaveProblemText,
  routerStatusText,
  usableModels,
} from "./labels";
import { PROVIDERS_TEXTS } from "./texts";

const key = (patch: Partial<VaultKeyDto> = {}): VaultKeyDto => ({
  lastFour: "1234",
  status: "valid",
  checkFailed: false,
  savedAt: "2026-12-21T12:00:00.000Z",
  checkedAt: "2026-12-21T12:00:01.000Z",
  ...patch,
});

const provider = (patch: Partial<ProviderDto> = {}): ProviderDto => ({
  id: "groq",
  name: "Groq",
  defaultModel: "openai/gpt-oss-20b",
  models: [
    { id: "openai/gpt-oss-20b", name: "GPT OSS 20B", efforts: ["low", "medium", "high"] },
    { id: "llama-3.3", name: "Llama 3.3", efforts: [] },
  ],
  connected: true,
  current: key({ lastFour: "1111" }),
  candidate: null,
  ...patch,
});

test("a busca acha o provedor e os modelos dele sem acento nem caixa", () => {
  const providers = [
    provider(),
    provider({ id: "openai", name: "OpenAI", models: [{ id: "gpt-6.2-sol", name: "GPT-6.2 Sol", efforts: ["high"] }] }),
  ];

  expect(filterProviders(providers, "")).toEqual(providers);
  expect(filterProviders(providers, "GROQ").map((item) => item.id)).toEqual(["groq"]);
  expect(filterProviders(providers, "gpt-6.2").map((item) => item.id)).toEqual(["openai"]);
  expect(filterProviders(providers, "gpt oss").map((item) => item.id)).toEqual(["groq"]);
  expect(filterProviders(providers, "nao existe")).toEqual([]);
});

test("os modelos oferecidos sao so os de provedores ligados, e o roteador aceita so os permitidos", () => {
  const providers = [
    provider({ id: "openai", name: "OpenAI", connected: false, current: null, models: [{ id: "gpt", name: "GPT", efforts: ["high"] }] }),
    provider({ id: "openrouter", name: "OpenRouter", connected: true, models: [{ id: "modelo/r", name: "Modelo R", efforts: [] }] }),
    provider(),
  ];

  expect(usableModels(providers).map((model) => `${model.provider}:${model.model}`)).toEqual([
    "openrouter:modelo/r",
    "groq:openai/gpt-oss-20b",
    "groq:llama-3.3",
  ]);
  expect(usableModels(providers, ["openrouter"]).map((model) => model.modelName)).toEqual(["Modelo R"]);
  expect(usableModels(providers, []).map((model) => model.modelName)).toEqual([]);
});

test("o esforco so aparece quando o modelo tem, e o marcado e o conhecido ou o medio", () => {
  expect(effortOptions([])).toEqual([]);
  expect(effortOptions(["low", "high"])).toEqual([
    { value: "low", label: "Baixo" },
    { value: "high", label: "Alto" },
  ]);
  expect(preferredEffort([], undefined)).toBe("medium");
  expect(preferredEffort(["low", "high"], "high")).toBe("high");
  expect(preferredEffort(["low", "high"], "max")).toBe("high");
  expect(preferredEffort(["low", "medium", "high"], "minimal")).toBe("low");
});

test("a chave da escolha vai e volta com id de provedor e de modelo", () => {
  const encoded = providerModelKey("openrouter", "openai/gpt-4o-mini");
  expect(encoded).toBe("openrouter::openai/gpt-4o-mini");
  expect(parseProviderModelKey(encoded)).toEqual({ provider: "openrouter", model: "openai/gpt-4o-mini" });
  expect(parseProviderModelKey("sem-separador")).toBeNull();
  expect(parseProviderModelKey("::modelo")).toBeNull();
  expect(parseProviderModelKey("provedor::")).toBeNull();
});

test("os nomes da escolha caem para os ids quando o provedor ou o modelo sumiu", () => {
  expect(modelDisplayNames([provider()], { provider: "groq", model: "llama-3.3" })).toEqual({
    providerName: "Groq",
    modelName: "Llama 3.3",
  });
  expect(modelDisplayNames([provider()], { provider: "sumiu", model: "velho" })).toEqual({
    providerName: "sumiu",
    modelName: "velho",
  });
});

test("so esta pendente enquanto o worker ainda vai conferir", () => {
  expect(providerPending(provider({ candidate: key({ status: "checking" }) }))).toBe(true);
  expect(providerPending(provider({ candidate: key({ status: "checking", checkFailed: true }) }))).toBe(false);
  expect(providerPending(provider())).toBe(false);
  expect(PROVIDERS_POLL_INTERVAL_MS).toBe(1000);
});

test("mudancas de chave viram anuncios com o nome do provedor", () => {
  const current = key({ status: "valid", lastFour: "1111" });
  expect(
    providerStatusAnnouncements(
      [provider({ current, candidate: key({ status: "checking", lastFour: "2222" }) })],
      [provider({ current, candidate: key({ status: "rejected", lastFour: "2222" }) })],
    ),
  ).toEqual(["Groq: a chave nova foi recusada. A chave anterior continua valendo."]);
  expect(
    providerStatusAnnouncements(
      [provider({ current: null, candidate: key({ status: "checking", lastFour: "2222" }) })],
      [provider({ current: key({ status: "valid", lastFour: "2222" }), candidate: null })],
    ),
  ).toEqual(["Groq: chave válida, termina em 2222."]);
  expect(
    providerStatusAnnouncements(
      [provider({ current })],
      [provider({ current: key({ status: "rejected", lastFour: "1111" }) })],
    ),
  ).toEqual(["Groq: a chave em uso foi recusada pelo serviço."]);
  expect(providerStatusAnnouncements([provider()], [provider()])).toEqual([]);
});

test("selos e tons do padrao e do roteador destacam o que falta", () => {
  expect(defaultModelBadge("ready")).toBe("Em uso");
  expect(defaultModelBadge("missing_key")).toBe("Sem chave");
  expect(defaultModelBadge("retired")).toBe("Aposentado");
  expect(defaultModelStatusTone("missing_key")).toBe("warning");
  expect(defaultModelStatusTone("retired")).toBe("warning");
  expect(defaultModelStatusTone("ready")).toBe("ok");

  expect(routerModelBadge("app")).toBe("Modelo do app");
  expect(routerModelBadge("missing_key")).toBe("Sem chave");
  expect(routerModelBadge("refused")).toBe("Chave recusada");
  expect(routerModelBadge("retired")).toBe("Aposentado");
  expect(routerModelStatusTone("missing_key")).toBe("warning");
  expect(routerModelStatusTone("refused")).toBe("warning");
  expect(routerModelStatusTone("ready")).toBe("ok");
});

test("o texto do padrao mostra o esforco so quando o modelo tem e avisa o que fazer sem chave ou aposentado", () => {
  const providers = [provider()];
  expect(defaultStatusText({ default: null, status: "unset" }, providers)).toBe(
    "Nenhum modelo padrão escolhido. Ligue um provedor abaixo ou escolha um modelo para começar.",
  );
  expect(
    defaultStatusText({ default: { provider: "groq", model: "openai/gpt-oss-20b", effort: "high" }, status: "ready" }, providers),
  ).toBe("Em uso: GPT OSS 20B (Groq) · esforço alto");
  expect(
    defaultStatusText({ default: { provider: "groq", model: "llama-3.3", effort: "high" }, status: "ready" }, providers),
  ).toBe("Em uso: Llama 3.3 (Groq)");
  expect(
    defaultStatusText({ default: { provider: "openai", model: "gpt", effort: "high" }, status: "missing_key" }, providers),
  ).toContain("Falta a chave do provedor openai");
  expect(
    defaultStatusText({ default: { provider: "groq", model: "velho", effort: "high" }, status: "retired" }, providers),
  ).toContain("O modelo velho (Groq) não está mais disponível");
});

test("o texto do roteador diz o que fazer em cada estado", () => {
  const providers = [provider({ id: "openrouter", name: "OpenRouter", models: [{ id: "modelo/r", name: "Modelo R", efforts: [] }] })];
  const base: RouterModelDto = { model: { provider: "openrouter", model: "modelo/r" }, status: "ready", providers: ["openrouter"] };

  expect(routerStatusText({ model: null, status: "app" }, providers)).toBe("Usando o modelo do app.");
  expect(routerStatusText(base, providers)).toBe("Usando: Modelo R (OpenRouter).");
  expect(routerStatusText({ ...base, status: "missing_key" }, providers)).toContain("Falta a chave do OpenRouter");
  expect(routerStatusText({ ...base, status: "refused" }, providers)).toContain("recusou a sua chave");
  expect(routerStatusText({ ...base, model: { provider: "openrouter", model: "sumiu" }, status: "retired" }, providers)).toContain("não está mais disponível");
});


test("a chave digitada segue as regras do Vault: de 8 a 4096 caracteres ASCII visíveis, sem espaços nas pontas", () => {
  expect(providerKeyProblem("   ", "OpenAI")).toBe(PROVIDERS_TEXTS.keyRequired("OpenAI"));
  expect(providerKeyProblem("curta", "OpenAI")).toBe(PROVIDERS_TEXTS.invalidKey);
  expect(providerKeyProblem("a".repeat(4097), "OpenAI")).toBe(PROVIDERS_TEXTS.invalidKey);
  expect(providerKeyProblem("chave com espaço", "OpenAI")).toBe(PROVIDERS_TEXTS.invalidKey);
  expect(providerKeyProblem("chavé-acentuada-1234", "OpenAI")).toBe(PROVIDERS_TEXTS.invalidKey);
  expect(providerKeyProblem("  sk-abcdefgh1234  \n", "OpenAI")).toBeUndefined();
  expect(providerKeyProblem("a".repeat(8), "OpenAI")).toBeUndefined();
  expect(providerKeyProblem("a".repeat(4096), "OpenAI")).toBeUndefined();
});

test("a recusa do modelo padrão e a do roteador escolhem o texto pelo código da API", () => {
  expect(defaultSaveProblemText("model_key_missing")).toBe(PROVIDERS_TEXTS.defaultSaveKeyMissing);
  expect(defaultSaveProblemText("model_key_refused")).toBe(PROVIDERS_TEXTS.defaultSaveKeyRefused);
  expect(defaultSaveProblemText("model_retired")).toBe(PROVIDERS_TEXTS.defaultSaveModelRetired);
  expect(defaultSaveProblemText("invalid_input")).toBe(PROVIDERS_TEXTS.defaultSaveInvalidEffort);
  expect(defaultSaveProblemText("model_privacy_unsupported")).toBe(PROVIDERS_TEXTS.defaultSaveFailure);
  expect(defaultSaveProblemText(undefined)).toBe(PROVIDERS_TEXTS.defaultSaveFailure);

  expect(routerSaveProblemText("model_key_missing")).toBe(PROVIDERS_TEXTS.routerSaveKeyMissing);
  expect(routerSaveProblemText("model_key_refused")).toBe(PROVIDERS_TEXTS.routerSaveKeyRefused);
  expect(routerSaveProblemText("model_retired")).toBe(PROVIDERS_TEXTS.routerSaveModelRetired);
  expect(routerSaveProblemText("model_privacy_unsupported")).toBe(PROVIDERS_TEXTS.routerSavePrivacyUnsupported);
  expect(routerSaveProblemText("invalid_input")).toBe(PROVIDERS_TEXTS.routerSaveFailure);
  expect(routerSaveProblemText(undefined)).toBe(PROVIDERS_TEXTS.routerSaveFailure);
});
