/**
 * Fixtures das APIs personalizadas da página "Provedores" (ADR 0098): as respostas do cadastro, validadas pelos schemas do
 * contrato, as recusas como a API as manda e as regras e os textos do web (`lib/providers/custom*`), para o Android dizer e aceitar
 * o mesmo.
 */
import "../css-stub";
import {
  type CustomApiDraft, CUSTOM_API_FORMATS, customApiAddress, customApiDraft, customApiInput, customApiProblem, customApiSummary, type CustomModelDraft,
  emptyCustomModel,
} from "@/lib/providers/custom";
import { CUSTOM_API_TEXTS } from "@/lib/providers/custom-texts";
import {
  CUSTOM_PROVIDER_LIMIT_CODE, CUSTOM_PROVIDER_URL_CODE, type CustomProviderDto, customProviderBaseUrl, MAX_CUSTOM_MODEL_TEXT, MAX_CUSTOM_PROVIDER_MODELS,
  MAX_CUSTOM_PROVIDER_NAME, MAX_CUSTOM_PROVIDER_URL, type ProviderDto,
} from "../../../packages/contracts/src/providers";
import { createCustomProviderInputSchema, customProviderSchema, providersSchema, updateCustomProviderInputSchema } from "../../../packages/contracts/src/schemas";
import type { VaultKeyDto } from "../../../packages/contracts/src/vault";

const ID = "custom-modelos-0123456789ab";
const SAVED: CustomProviderDto = customProviderSchema.parse({
  id: ID,
  name: "Modelos de Teste",
  baseUrl: "https://models.exemplo.com/v1",
  api: "openai-completions",
  authHeader: true,
  models: [
    { id: "modelo-grande", name: "Modelo Grande", reasoning: true, images: false, contextWindow: 200_000, maxTokens: 32_000 },
    { id: "modelo-pequeno", name: "modelo-pequeno", reasoning: false, images: true, contextWindow: 128_000, maxTokens: 16_384 },
  ],
});
const RENAMED: CustomProviderDto = customProviderSchema.parse({ ...SAVED, name: "API nova", api: "anthropic-messages", authHeader: false, models: SAVED.models.slice(0, 1) });

/** A linha de uma API personalizada em `GET /api/ai/providers`. */
export const customApiRow = (patch: Partial<ProviderDto> = {}, saved = SAVED): ProviderDto => {
  const { id, name, ...custom } = saved;
  return {
    id, name, custom, defaultModel: custom.models[0]?.id ?? "", connected: false, current: null, candidate: null,
    models: custom.models.map((model) => ({ id: model.id, name: model.name, efforts: model.reasoning ? ["low", "medium", "high"] : [] })), ...patch,
  };
};

const OPENAI: ProviderDto = {
  id: "openai", name: "OpenAI", defaultModel: "gpt-6.2-sol", connected: false, current: null, candidate: null,
  models: [{ id: "gpt-6.2-sol", name: "GPT 6.2 Sol", efforts: ["low", "medium", "high"] }],
};
const checking = (checkFailed = false): VaultKeyDto => ({ lastFour: "z9z9", status: "checking", checkFailed, savedAt: "2026-12-21T12:00:00.000Z", checkedAt: null });
const valid: VaultKeyDto = { ...checking(), status: "valid", checkedAt: "2026-12-21T12:00:03.000Z" };
const catalog = (...providers: ProviderDto[]) => providersSchema.parse({ published: true, ready: true, providers });

const ADDRESSES = [
  "https://models.exemplo.com/v1", "  https://models.exemplo.com/v1/  ", "HTTPS://Models.Exemplo.com", "https://models.exemplo.com:443/v1", "https://models.exemplo.com./v1",
  "https://münchen.de/v1", "http://models.exemplo.com", "https://models.exemplo.com:8443", "https://a:b@models.exemplo.com", "https://models.exemplo.com/v1?key=1",
  "https://models.exemplo.com/v1#a", "https://10.0.0.1/v1", "https://[::1]/v1", "https://0x7f.1", "https://localhost", "https://api.local", "https://api.svc", "https://api.internal/v1",
  "https://models exemplo.com", "https://{conta}.exemplo.com", "models.exemplo.com", "https://", "", `https://models.exemplo.com/${"a".repeat(MAX_CUSTOM_PROVIDER_URL)}`,
];

const model = (patch: Partial<CustomModelDraft> = {}): CustomModelDraft => ({ ...emptyCustomModel(), id: "modelo-grande", ...patch });
const draft = (patch: Partial<CustomApiDraft> = {}): CustomApiDraft => ({ ...customApiDraft(), name: "Teste", baseUrl: SAVED.baseUrl, models: [model()], ...patch });

const DRAFTS: CustomApiDraft[] = [
  customApiDraft(),
  draft(),
  draft({ name: "   " }),
  draft({ name: "  Com espaços  ", key: "  sk-teste-0000  " }),
  draft({ baseUrl: "http://models.exemplo.com" }),
  draft({ api: "anthropic-messages", authHeader: false }),
  draft({ api: "openai-responses", authHeader: false }),
  draft({ models: [model({ id: " " })] }),
  draft({ models: [model({ id: "modelo um" })] }),
  draft({ models: [model({ id: "modelo-é" })] }),
  draft({ models: [model(), model({ id: " modelo-grande " })] }),
  draft({ models: [model(), model({ id: "org/modelo:b", name: " Outro ", reasoning: true, images: true, contextWindow: " 200000 ", maxTokens: "8192" })] }),
  ...["", "0", "128k", "-1", "1.5", "999999999", "255", "256", "3999", "4000"].flatMap((value) => [draft({ models: [model({ contextWindow: value })] }), draft({ models: [model({ maxTokens: value })] })]),
  draft({ key: "curta" }),
  draft({ key: "sk-teste 0000" }),
  draft({ key: "sk-teste-é000" }),
];

const samples: Record<string, readonly (readonly unknown[])[]> = {
  modelTitle: [[2]],
  removeModel: [[2]],
  added: [["Teste"]],
  saved: [["Teste"]],
  tokensInvalid: [["4.000", "10.000.000"]],
  modelCount: [[1], [3]],
  editLabel: [["Teste"]],
  removeLabel: [["Teste"]],
  removeQuestion: [["Teste"]],
  removed: [["Teste"]],
};

const texts = () => Object.fromEntries(Object.entries(CUSTOM_API_TEXTS).map(([name, value]) => {
  if (typeof value !== "function") return [name, value];
  const inputs = samples[name];
  if (!inputs) throw new Error(`Falta um exemplo para o texto "${name}" das APIs personalizadas.`);
  const run = value as (...args: unknown[]) => string;
  return [name, inputs.map((args) => ({ args, result: run(...args) }))];
}));

/** O que o formulário manda, com a prova de que a API o aceita. */
const input = (entry: CustomApiDraft) => {
  if (customApiProblem(entry, true)) return null;
  const sent = customApiInput(entry);
  createCustomProviderInputSchema.parse({ ...sent, baseUrl: entry.baseUrl.trim() });
  updateCustomProviderInputSchema.parse(sent);
  return sent;
};

export function customApiFixtures() {
  return {
    "custom-api-saved": SAVED,
    "custom-api-renamed": RENAMED,
    "custom-api-refusal-limit": { error: "Limite de APIs personalizadas.", code: CUSTOM_PROVIDER_LIMIT_CODE },
    "custom-api-refusal-url": { error: "Endereço não aceito.", code: CUSTOM_PROVIDER_URL_CODE },
    "custom-api-refusal-sensitive": { error: "Isso parece uma chave de API. Tire-a e envie de novo.", code: "sensitive_data" },
    "providers-custom-none": catalog(OPENAI),
    "providers-custom-new": catalog(customApiRow(), OPENAI),
    "providers-custom-checking": catalog(customApiRow({ candidate: checking() }), OPENAI),
    "providers-custom-no-answer": catalog(customApiRow({ candidate: checking(true) }), OPENAI),
    "providers-custom-connected": catalog(customApiRow({ connected: true, current: valid }), OPENAI),
    "providers-custom-renamed": catalog(customApiRow({ connected: true, current: valid }, RENAMED), OPENAI),
    "custom-api-texts": texts(),
    "custom-api-rules": {
      limits: { name: MAX_CUSTOM_PROVIDER_NAME, url: MAX_CUSTOM_PROVIDER_URL, modelText: MAX_CUSTOM_MODEL_TEXT, models: MAX_CUSTOM_PROVIDER_MODELS },
      formats: CUSTOM_API_FORMATS.map(({ api, label }) => ({ api, label })),
      addresses: ADDRESSES.map((typed) => ({ typed, accepted: customProviderBaseUrl(typed) !== undefined })),
      problems: DRAFTS.flatMap((entry) => [true, false].map((creating) => ({ draft: entry, creating, result: customApiProblem(entry, creating) ?? null }))),
      inputs: DRAFTS.map((entry) => ({ draft: entry, result: input(entry) })),
      /** O formulário de editar, e o que a linha mostra. */
      saved: [SAVED, RENAMED].map((entry) => {
        const row = customApiRow({}, entry);
        return { provider: providersSchema.parse({ published: true, ready: true, providers: [row] }).providers[0], draft: customApiDraft(row), address: customApiAddress(entry), summary: customApiSummary(entry) };
      }),
    },
  };
}
