import {
  type CreateCustomProviderInput,
  CUSTOM_PROVIDER_PREFIX,
  type CustomProviderModel,
  customProviderAddress,
  MAX_CUSTOM_PROVIDERS,
  type UpdateCustomProviderInput,
} from "@repo/contracts";
import { ulid } from "ulid";
import { CustomProviderError, CustomProviderNotFoundError } from "./custom-provider.errors";
import type { CustomProvider, CustomProviderStore } from "./custom-provider-store";

/** Sem repetir identificador (vale o primeiro); sem nome, o modelo se chama pelo identificador. */
function modelsOf(models: UpdateCustomProviderInput["models"]): CustomProviderModel[] {
  const byId = new Map<string, CustomProviderModel>();
  for (const { id, name } of models) if (!byId.has(id)) byId.set(id, { id, name: name || id });
  return [...byId.values()];
}

/** Dois com o mesmo nome seriam iguais no seletor de modelos. */
function refuseTakenName(current: readonly CustomProvider[], name: string, except?: string): void {
  const wanted = name.toLowerCase();
  if (current.some((entry) => entry.id !== except && entry.name.toLowerCase() === wanted)) throw new CustomProviderError("custom_provider_name_taken");
}

export async function addCustomProvider(store: CustomProviderStore, userId: string, input: CreateCustomProviderInput): Promise<CustomProvider> {
  const baseUrl = customProviderAddress(input.baseUrl);
  if (!baseUrl) throw new CustomProviderError("custom_provider_address_invalid");
  return store.save(userId, (current) => {
    refuseTakenName(current, input.name);
    if (current.length >= MAX_CUSTOM_PROVIDERS) throw new CustomProviderError("custom_provider_limit_reached");
    return { id: `${CUSTOM_PROVIDER_PREFIX}${ulid().toLowerCase()}`, name: input.name, baseUrl, models: modelsOf(input.models) };
  });
}

/** Troca o nome e os modelos. O endereco fica: outro endereco e outro provedor, com a chave colada de novo. */
export function updateCustomProvider(store: CustomProviderStore, userId: string, id: string, input: UpdateCustomProviderInput): Promise<CustomProvider> {
  return store.save(userId, (current) => {
    const found = current.find((entry) => entry.id === id);
    if (!found) throw new CustomProviderNotFoundError();
    refuseTakenName(current, input.name, id);
    return { ...found, name: input.name, models: modelsOf(input.models) };
  });
}

export async function removeCustomProvider(store: CustomProviderStore, userId: string, id: string): Promise<void> {
  if (!(await store.remove(userId, id))) throw new CustomProviderNotFoundError();
}
