import { effectiveEffort, type ModelEffort, type ModelSelection } from "@repo/contracts";
import type {
  DefaultModelDto,
  DefaultModelStatus,
  ProviderDto,
  RouterModelDto,
  RouterModelSelection,
  RouterModelStatus,
} from "@repo/contracts/providers";
import { VAULT_KEY_MAX_LENGTH, VAULT_KEY_MIN_LENGTH, type VaultKeyDto } from "@repo/contracts/vault";
import { EFFORT_LABELS } from "@/lib/agent-chat/model-selection";
import { vaultStatusLabel, vaultStatusTone, vaultWaitLabel } from "@/lib/vault/labels";
import { PROVIDERS_TEXTS as TEXTS } from "./texts";

// Da tela "Provedores", que o web não tem mais: quem importa é o gerador de fixtures do Android, até o #522 trocar a tela de lá.

/**
 * Quanto a tela espera para reler os provedores enquanto alguma chave ainda "confere" sem `checkFailed`. Fica em `lib/`
 * para o Android (`#484`) usar o mesmo intervalo.
 */
export const PROVIDERS_POLL_INTERVAL_MS = 1000;

/** A situacao de uma chave e a espera do limite de gravacao sao as mesmas do Vault. */
export const providerKeyStatusLabel = vaultStatusLabel;
export const providerKeyStatusTone = vaultStatusTone;
export const providerWaitLabel = vaultWaitLabel;

/** Um modelo que a pessoa pode usar agora: o provedor dele esta ligado (e, no roteador, na lista permitida). */
export interface UsableModel {
  provider: string;
  providerName: string;
  model: string;
  modelName: string;
  efforts: ModelEffort[];
}

export function providerModelKey(provider: string, model: string): string {
  return `${provider}::${model}`;
}

export function parseProviderModelKey(key: string): { provider: string; model: string } | null {
  const split = key.indexOf("::");
  if (split <= 0 || split === key.length - 2) return null;
  return { provider: key.slice(0, split), model: key.slice(split + 2) };
}

/** Sem acento e sem caixa: "openai" acha "OpenAI" e "gemini" acha um modelo do OpenRouter. */
function normalize(text: string): string {
  return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

/** A busca da tela: toda palavra precisa estar no nome ou no id do provedor, ou no nome/id de um modelo dele. */
export function filterProviders(providers: readonly ProviderDto[], query: string): readonly ProviderDto[] {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return providers;
  return providers.filter((provider) => {
    const haystack = normalize(
      `${provider.name} ${provider.id} ${provider.models.map((model) => `${model.name} ${model.id}`).join(" ")}`,
    );
    return words.every((word) => haystack.includes(word));
  });
}

/**
 * Os modelos que a pessoa pode usar agora: so os provedores que ela ligou (`connected`, com chave aceita em vigor). Para
 * o roteador, `allowedProviders` restringe ainda mais (so o OpenRouter, por privacidade).
 */
export function usableModels(providers: readonly ProviderDto[], allowedProviders?: readonly string[]): UsableModel[] {
  return providers
    .filter((provider) => provider.connected && (!allowedProviders || allowedProviders.includes(provider.id)))
    .flatMap((provider) =>
      provider.models.map((model) => ({
        provider: provider.id,
        providerName: provider.name,
        model: model.id,
        modelName: model.name,
        efforts: [...model.efforts],
      })),
    );
}

/** Os nomes para mostrar uma escolha, mesmo quando o provedor ou o modelo saiu do catalogo. */
export function modelDisplayNames(
  providers: readonly ProviderDto[],
  selection: Pick<ModelSelection, "provider" | "model"> | Pick<RouterModelSelection, "provider" | "model">,
): { providerName: string; modelName: string } {
  const provider = providers.find((entry) => entry.id === selection.provider);
  const model = provider?.models.find((entry) => entry.id === selection.model);
  return {
    providerName: provider?.name ?? selection.provider,
    modelName: model?.name ?? selection.model,
  };
}

export function effortOptions(efforts: readonly ModelEffort[]): { value: ModelEffort; label: string }[] {
  return efforts.map((effort) => ({ value: effort, label: EFFORT_LABELS[effort] }));
}

/** O esforco que a tela marca: o efetivo do que vinha na escolha, ou o de "Médio" numa escolha nova. */
export function preferredEffort(efforts: readonly ModelEffort[], wanted: ModelEffort = "medium"): ModelEffort {
  return effectiveEffort(wanted, efforts);
}

/** Ainda pode mudar sozinha: alguma chave do provedor esta "conferindo" e o worker ainda nao desistiu. */
export function providerPending(provider: Pick<ProviderDto, "current" | "candidate">): boolean {
  return [provider.current, provider.candidate].some((key) => key?.status === "checking" && !key.checkFailed);
}

function keySignature(key: VaultKeyDto | null): string {
  return key ? `${key.status}:${key.checkFailed ? "1" : "0"}:${key.lastFour ?? ""}` : "";
}

/** As mudancas de situacao entre duas leituras, com o nome do provedor, para o leitor de tela anunciar. */
export function providerStatusAnnouncements(previous: readonly ProviderDto[], next: readonly ProviderDto[]): string[] {
  const before = new Map(previous.map((provider) => [provider.id, provider]));
  const messages: string[] = [];
  for (const provider of next) {
    const old = before.get(provider.id);
    if (!old) continue;
    const oldCandidate = old.candidate;
    const candidate = provider.candidate;
    const oldCurrent = old.current;
    const current = provider.current;

    if (candidate && oldCandidate && keySignature(candidate) !== keySignature(oldCandidate)) {
      if (candidate.status === "rejected") {
        messages.push(
          current
            ? `${provider.name}: a chave nova foi recusada. A chave anterior continua valendo.`
            : `${provider.name}: chave recusada.`,
        );
      } else if (candidate.status === "valid") {
        messages.push(`${provider.name}: chave válida.`);
      } else if (candidate.status === "checking" && candidate.checkFailed) {
        messages.push(`${provider.name}: o serviço não respondeu à chave nova.`);
      } else {
        messages.push(`${provider.name}: ${providerKeyStatusLabel(candidate)}.`);
      }
      continue;
    }

    if (oldCandidate && !candidate && current?.status === "valid" && keySignature(current) !== keySignature(oldCurrent)) {
      messages.push(
        `${provider.name}: chave válida${current.lastFour ? `, ${TEXTS.lastFour(current.lastFour)}` : ""}.`,
      );
      continue;
    }

    if (current && oldCurrent && keySignature(current) !== keySignature(oldCurrent)) {
      if (current.status === "rejected") messages.push(`${provider.name}: a chave em uso foi recusada pelo serviço.`);
      else if (current.status === "valid") messages.push(`${provider.name}: chave válida.`);
      else messages.push(`${provider.name}: ${providerKeyStatusLabel(current)}.`);
    }
  }
  return messages;
}

/** O selo do modelo padrao; `missing_key` e `retired` sao avisos. */
export function defaultModelBadge(status: DefaultModelStatus): string {
  switch (status) {
    case "ready":
      return TEXTS.defaultBadgeReady;
    case "missing_key":
      return TEXTS.defaultBadgeMissingKey;
    case "retired":
      return TEXTS.defaultBadgeRetired;
    case "unset":
      return TEXTS.defaultBadgeUnset;
  }
}

export function defaultModelStatusTone(status: DefaultModelStatus): "ok" | "warning" | "neutral" {
  if (status === "ready") return "ok";
  if (status === "missing_key" || status === "retired") return "warning";
  return "neutral";
}

/** O selo do roteador; `missing_key`, `refused` e `retired` sao avisos. */
export function routerModelBadge(status: RouterModelStatus): string {
  switch (status) {
    case "ready":
      return TEXTS.routerBadgeReady;
    case "missing_key":
      return TEXTS.routerBadgeMissingKey;
    case "refused":
      return TEXTS.routerBadgeRefused;
    case "retired":
      return TEXTS.routerBadgeRetired;
    case "app":
      return TEXTS.routerBadgeApp;
  }
}

export function routerModelStatusTone(status: RouterModelStatus): "ok" | "warning" | "neutral" {
  if (status === "ready") return "ok";
  if (status === "missing_key" || status === "refused" || status === "retired") return "warning";
  return "neutral";
}

/** O que a secao do modelo padrao diz sobre o estado agora; o esforco so aparece quando o modelo o tem. */
export function defaultStatusText(model: DefaultModelDto, providers: readonly ProviderDto[]): string {
  if (!model.default || model.status === "unset") return TEXTS.defaultUnset;
  const { providerName, modelName } = modelDisplayNames(providers, model.default);
  if (model.status === "ready") {
    const found = providers.find((provider) => provider.id === model.default?.provider)?.models.find((entry) => entry.id === model.default?.model);
    const effort = found && found.efforts.length > 0 ? EFFORT_LABELS[model.default.effort] : null;
    return TEXTS.defaultReady(modelName, providerName, effort);
  }
  if (model.status === "missing_key") return TEXTS.defaultMissingKey(modelName, providerName);
  return TEXTS.defaultRetired(modelName, providerName);
}

/** O que a secao do roteador diz sobre o estado agora. */
export function routerStatusText(
  router: Pick<RouterModelDto, "model" | "status">,
  providers: readonly ProviderDto[],
): string {
  if (router.status === "app" || !router.model) return TEXTS.routerApp;
  const { providerName, modelName } = modelDisplayNames(providers, router.model);
  if (router.status === "ready") return TEXTS.routerReady(modelName, providerName);
  if (router.status === "missing_key") return TEXTS.routerMissingKey(providerName);
  if (router.status === "refused") return TEXTS.routerRefused(providerName);
  return TEXTS.routerRetired(modelName, providerName);
}

/**
 * A chave digitada segue as mesmas regras da tela do Vault (e do contrato): ASCII visivel, de 8 a 4096 caracteres, sem
 * espacos nas pontas. Devolve o aviso da tela, ou `undefined` quando a chave pode ir. Fica em `lib/` para o Android (#484).
 */
export function providerKeyProblem(value: string, providerName: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) return TEXTS.keyRequired(providerName);
  if (trimmed.length < VAULT_KEY_MIN_LENGTH || trimmed.length > VAULT_KEY_MAX_LENGTH || !/^[\x21-\x7e]+$/.test(trimmed)) {
    return TEXTS.invalidKey;
  }
  return undefined;
}

/** O que a tela diz quando `PUT /api/ai/default-model` recusa, pelo `code` que a API mandou. */
export function defaultSaveProblemText(code: string | undefined): string {
  switch (code) {
    case "model_key_missing":
      return TEXTS.defaultSaveKeyMissing;
    case "model_key_refused":
      return TEXTS.defaultSaveKeyRefused;
    case "model_retired":
      return TEXTS.defaultSaveModelRetired;
    case "invalid_input":
      return TEXTS.defaultSaveInvalidEffort;
    default:
      return TEXTS.defaultSaveFailure;
  }
}

/** O que a tela diz quando `PUT /api/ai/router-model` recusa, pelo `code` que a API mandou. */
export function routerSaveProblemText(code: string | undefined): string {
  switch (code) {
    case "model_key_missing":
      return TEXTS.routerSaveKeyMissing;
    case "model_key_refused":
      return TEXTS.routerSaveKeyRefused;
    case "model_retired":
      return TEXTS.routerSaveModelRetired;
    case "model_privacy_unsupported":
      return TEXTS.routerSavePrivacyUnsupported;
    default:
      return TEXTS.routerSaveFailure;
  }
}
