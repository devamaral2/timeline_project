import {
  CUSTOM_MODEL_ID_PATTERN, CUSTOM_PROVIDER_ERROR_MESSAGES, type CustomProviderDto, type CustomProviderErrorCode, customProviderAddress, type UpdateCustomProviderInput,
} from "@repo/contracts/custom-providers";
import type { ProviderDto } from "@repo/contracts/providers";
import { VAULT_KEY_MIN_LENGTH } from "@repo/contracts/vault";
import { type Service, wayStatus } from "@/lib/providers/services";

/** O que a seção "Outros provedores" de Conexões diz (ADR 0098). O Android diz o mesmo (fixture `custom-providers`). */
export const CUSTOM_PROVIDER_TEXTS = {
  title: "Outros provedores",
  intro: "Para usar modelos de um serviço que não está em Provedores: basta ele ser compatível com a API da OpenAI. Não precisa do Composio.",
  empty: "Nenhum provedor adicionado ainda.",
  loadFailed: "Não foi possível carregar os seus provedores. Confira a internet e tente de novo.",
  loading: "Carregando os seus provedores...",
  retry: "Tentar de novo",
  add: "Adicionar provedor",
  adding: "Adicionando...",
  submit: "Adicionar",
  cancel: "Cancelar",
  edit: "Editar",
  editLabel: (name: string) => `Editar ${name}`,
  close: "Fechar",
  closeLabel: (name: string) => `Fechar ${name}`,

  name: "Nome",
  namePlaceholder: "Como você quer chamá-lo",
  address: "Endereço da API",
  addressPlaceholder: "https://modelos.exemplo.com/v1",
  addressHelp: "O endereço base que o serviço informa, quase sempre terminado em /v1.",
  addressLocked: "O endereço não muda. Para usar outro, remova este provedor e adicione de novo.",
  models: "Modelos",
  modelsHelp: "O identificador é o que o serviço espera receber. O primeiro modelo da lista confere a chave.",
  modelId: "Identificador do modelo",
  modelName: "Nome do modelo (opcional)",
  addModel: "Adicionar modelo",
  removeModel: (position: number) => `Tirar o modelo ${position}`,
  key: "Chave de API",
  keyPlaceholder: "Cole a chave aqui",
  save: "Salvar alterações",
  saving: "Salvando...",
  saved: (name: string) => `${name} salvo.`,

  nameMissing: "Dê um nome ao provedor.",
  modelMissing: "Informe o identificador de pelo menos um modelo.",
  modelSpaces: "O identificador do modelo não tem espaços nem acentos.",
  keyMissing: "Cole a chave que o serviço deu a você.",
  saveFailed: "Não foi possível salvar. Confira a internet e tente de novo.",
  keyNotSaved: (name: string, reason: string) => `${name} foi adicionado, mas sem a chave. ${reason}`,
  noAnswer: "Não consegui conferir a chave. Confira o endereço e o primeiro modelo, e cole a chave de novo.",
  noAnswerNew: "Não consegui conferir a chave nova. A anterior continua valendo.",

  remove: "Remover provedor",
  removeQuestion: (name: string) => `Remover ${name}?`,
  removeNote: "A chave dele também é apagada, e os agentes e as conversas que o usam vão pedir outro modelo.",
  confirmRemove: "Remover o provedor",
  removing: "Removendo...",
  removed: (name: string) => `${name} removido.`,
  removeFailed: "Não foi possível remover o provedor. Tente de novo.",
} as const;

const TEXTS = CUSTOM_PROVIDER_TEXTS;

/** O provedor na forma que o campo de chave das outras páginas usa. */
export function asProvider({ id, name, models, connected, current, candidate }: CustomProviderDto): ProviderDto {
  return { id, name, defaultModel: models[0]?.id ?? "", models: models.map((model) => ({ ...model, efforts: [] })), connected, current, candidate };
}

export function asService(provider: CustomProviderDto): Service {
  const { id, name, connected } = provider;
  return { id, name, of: `de ${name}`, who: "o serviço", by: `Por ${name}`, api: asProvider(provider), local: false, connected };
}

/** A situação da chave na linha. Sem resposta, a causa mais comum é o endereço ou o modelo, que só a pessoa sabe conferir. */
export function customProviderStatus(provider: CustomProviderDto): { text: string; alert: boolean } {
  if (provider.candidate?.checkFailed) return { text: provider.current?.status === "valid" ? TEXTS.noAnswerNew : TEXTS.noAnswer, alert: true };
  return wayStatus("key", asProvider(provider), true);
}

/** "models.exemplo.com/v1 · 2 modelos". */
export function customProviderSummary({ baseUrl, models }: Pick<CustomProviderDto, "baseUrl" | "models">): string {
  return `${baseUrl.replace("https://", "")} · ${models.length === 1 ? "1 modelo" : `${models.length} modelos`}`;
}

export interface CustomProviderDraft {
  name: string;
  address: string;
  models: { id: string; name: string }[];
  key: string;
}

export type CustomProviderField = "name" | "address" | "models" | "key";

/** O primeiro campo que falta ou não serve. Ao editar, o endereço e a chave ficam de fora. */
export function draftProblem(draft: CustomProviderDraft, editing: boolean): { field: CustomProviderField; text: string } | undefined {
  if (!draft.name.trim()) return { field: "name", text: TEXTS.nameMissing };
  if (!editing && !customProviderAddress(draft.address)) return { field: "address", text: CUSTOM_PROVIDER_ERROR_MESSAGES.custom_provider_address_invalid };
  const ids = draft.models.map((model) => model.id.trim());
  if (!ids.some(Boolean) || draft.models.some((model) => model.name.trim() && !model.id.trim())) return { field: "models", text: TEXTS.modelMissing };
  if (ids.some((id) => id && !CUSTOM_MODEL_ID_PATTERN.test(id))) return { field: "models", text: TEXTS.modelSpaces };
  if (!editing && draft.key.trim().length < VAULT_KEY_MIN_LENGTH) return { field: "key", text: TEXTS.keyMissing };
  return undefined;
}

/** O que vai à API: sem as linhas de modelo vazias. */
export function draftInput(draft: CustomProviderDraft): UpdateCustomProviderInput {
  return {
    name: draft.name.trim(),
    models: draft.models.filter((model) => model.id.trim()).map((model) => ({ id: model.id.trim(), ...(model.name.trim() ? { name: model.name.trim() } : {}) })),
  };
}

/** O campo e o texto de uma recusa da API pelo `code`; sem um conhecido, o erro geral. */
export function customProviderFailure(code: string | undefined): { field?: CustomProviderField; text: string } {
  if (!code || !Object.hasOwn(CUSTOM_PROVIDER_ERROR_MESSAGES, code)) return { text: TEXTS.saveFailed };
  const known = code as CustomProviderErrorCode;
  const text = CUSTOM_PROVIDER_ERROR_MESSAGES[known];
  if (known === "custom_provider_address_invalid") return { field: "address", text };
  return known === "custom_provider_name_taken" ? { field: "name", text } : { text };
}
