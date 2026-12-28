import {
  CUSTOM_MODEL_CONTEXT_RANGE, CUSTOM_MODEL_CONTEXT_WINDOW, CUSTOM_MODEL_MAX_TOKENS, CUSTOM_MODEL_MAX_TOKENS_RANGE, customProviderBaseUrl,
  type CustomProviderApi, type CustomProviderConfig, type CustomProviderDto, type ProviderDto, type UpdateCustomProviderInput,
} from "@repo/contracts/providers";
import { VAULT_KEY_MIN_LENGTH } from "@repo/contracts/vault";
import { CUSTOM_API_TEXTS as TEXTS } from "./custom-texts";
import { PROVIDERS_TEXTS } from "./texts";

/**
 * As regras do formulário de uma API personalizada (ADR 0098): o que se digita, o que falta e o que vai para a API. Funções puras,
 * sem React, para o Android as reproduzir pelas fixtures.
 */

/** Um modelo como está no formulário: os números são o texto digitado. */
export interface CustomModelDraft {
  id: string;
  name: string;
  contextWindow: string;
  maxTokens: string;
  reasoning: boolean;
  images: boolean;
}

export interface CustomApiDraft {
  name: string;
  baseUrl: string;
  api: CustomProviderApi;
  authHeader: boolean;
  models: CustomModelDraft[];
  /** Só ao adicionar: depois, a chave se troca na própria linha. */
  key: string;
}

export const CUSTOM_API_FORMATS: readonly { api: CustomProviderApi; label: string }[] = [
  { api: "openai-completions", label: TEXTS.formatCompletions },
  { api: "openai-responses", label: TEXTS.formatResponses },
  { api: "anthropic-messages", label: TEXTS.formatAnthropic },
];

export const emptyCustomModel = (): CustomModelDraft => ({
  id: "", name: "", contextWindow: String(CUSTOM_MODEL_CONTEXT_WINDOW), maxTokens: String(CUSTOM_MODEL_MAX_TOKENS), reasoning: false, images: false,
});

/** O formulário vazio, ou com o que a API já tem. O nome igual ao id é o que a API preencheu sozinha. */
export function customApiDraft(provider?: Pick<ProviderDto, "name" | "custom">): CustomApiDraft {
  const config = provider?.custom;
  if (!provider || !config) return { name: "", baseUrl: "", api: "openai-completions", authHeader: true, models: [emptyCustomModel()], key: "" };
  return {
    name: provider.name, baseUrl: config.baseUrl, api: config.api, authHeader: config.authHeader, key: "",
    models: config.models.map((model) => ({
      id: model.id, name: model.name === model.id ? "" : model.name, contextWindow: String(model.contextWindow), maxTokens: String(model.maxTokens),
      reasoning: model.reasoning, images: model.images,
    })),
  };
}

/** `field` é onde o foco vai; num modelo, `model` é a posição dele. */
export interface CustomApiProblem {
  field: "name" | "baseUrl" | "id" | "contextWindow" | "maxTokens" | "key";
  model?: number;
  text: string;
}

const thousands = (value: number) => value.toLocaleString("pt-BR");
const tokens = (text: string) => (/^\d{1,9}$/.test(text.trim()) ? Number(text.trim()) : Number.NaN);

function modelProblem(models: readonly CustomModelDraft[], position: number): CustomApiProblem | undefined {
  const model = models[position]!;
  const id = model.id.trim();
  if (!id) return { field: "id", model: position, text: TEXTS.modelIdMissing };
  if (!/^[\x21-\x7e]+$/.test(id)) return { field: "id", model: position, text: TEXTS.modelIdInvalid };
  if (models.slice(0, position).some((other) => other.id.trim() === id)) return { field: "id", model: position, text: TEXTS.modelIdRepeated };
  for (const [field, { min, max }] of [["contextWindow", CUSTOM_MODEL_CONTEXT_RANGE], ["maxTokens", CUSTOM_MODEL_MAX_TOKENS_RANGE]] as const) {
    const value = tokens(model[field]);
    if (!(value >= min && value <= max)) return { field, model: position, text: TEXTS.tokensInvalid(thousands(min), thousands(max)) };
  }
  return undefined;
}

/** O primeiro problema, na ordem do formulário; `undefined` quando dá para enviar. O endereço de uma API que existe não muda. */
export function customApiProblem(draft: CustomApiDraft, creating: boolean): CustomApiProblem | undefined {
  if (!draft.name.trim()) return { field: "name", text: TEXTS.nameMissing };
  if (creating && !customProviderBaseUrl(draft.baseUrl)) return { field: "baseUrl", text: TEXTS.urlInvalid };
  for (let position = 0; position < draft.models.length; position += 1) {
    const problem = modelProblem(draft.models, position);
    if (problem) return problem;
  }
  const key = draft.key.trim();
  if (creating && key && (key.length < VAULT_KEY_MIN_LENGTH || !/^[\x21-\x7e]+$/.test(key))) return { field: "key", text: PROVIDERS_TEXTS.invalidKey };
  return undefined;
}

/** O corpo do `PUT`; o do `POST` é este mais o endereço. As APIs da OpenAI já mandam a chave como `Bearer`. */
export function customApiInput(draft: CustomApiDraft): UpdateCustomProviderInput {
  return {
    name: draft.name.trim(),
    api: draft.api,
    authHeader: draft.api !== "anthropic-messages" || draft.authHeader,
    models: draft.models.map((model) => ({
      id: model.id.trim(),
      ...(model.name.trim() ? { name: model.name.trim() } : {}),
      reasoning: model.reasoning, images: model.images, contextWindow: tokens(model.contextWindow), maxTokens: tokens(model.maxTokens),
    })),
  };
}

/** A linha de uma API que acabou de ser salva, antes de a lista ser relida. Os níveis de raciocínio só vêm na releitura. */
export function customApiProvider(saved: CustomProviderDto, previous?: ProviderDto): ProviderDto {
  const { id, name, ...custom } = saved;
  return {
    connected: false, current: null, candidate: null, ...previous,
    id, name, defaultModel: custom.models[0]?.id ?? "", models: custom.models.map((model) => ({ id: model.id, name: model.name, efforts: [] })), custom,
  };
}

/** O endereço como a linha o mostra, e quantos modelos a API tem. */
export const customApiAddress = (config: Pick<CustomProviderConfig, "baseUrl">): string => config.baseUrl.replace(/^https:\/\//, "");
export const customApiSummary = (config: Pick<CustomProviderConfig, "api" | "models">): string =>
  `${CUSTOM_API_FORMATS.find((format) => format.api === config.api)?.label ?? config.api} · ${TEXTS.modelCount(config.models.length)}`;
