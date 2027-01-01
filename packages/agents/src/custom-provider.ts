/**
 * As APIs personalizadas (ADR 0098) sem o pi: o cadastro que a pessoa fez e como ele entra no catalogo dela. A API e o worker
 * usam a mesma copia; quem monta o provedor do pi e `custom-provider-pi.ts`, so no worker.
 */
import { isMachineProvider, type MachineProvider, machineProviderSnapshot } from "./machine-provider";
import type { ModelEffort } from "./model-catalog";
import type { ProviderSnapshot } from "./provider-catalog-repository";

/** O cadastro como o `app.db` o guarda (o `CustomProviderRecord` do dominio satisfaz a forma). */
export interface CustomProvider {
  id: string;
  name: string;
  baseUrl: string;
  api: "openai-completions" | "openai-responses" | "anthropic-messages";
  authHeader: boolean;
  models: readonly {
    id: string;
    name: string;
    reasoning: boolean;
    images: boolean;
    contextWindow: number;
    maxTokens: number;
  }[];
}

/** Os niveis que o pi da a um modelo que raciocina e nao traz mapa proprio; um teste confere com o pi instalado. */
export const CUSTOM_REASONING_EFFORTS: readonly ModelEffort[] = ["none", "minimal", "low", "medium", "high"];

/** O id e de uma API personalizada. O prefixo e o de `@repo/contracts/providers` (um teste da API o confere). */
export const isCustomProvider = (id: string): boolean => id.startsWith("custom-");

/**
 * O nome de um provedor numa frase. Sem o nome (a API saiu, ou so se guardou o id), o id de um provedor do catalogo da para ler; o de
 * uma API personalizada nao da. O rotulo e o de `@repo/contracts/providers` (um teste da API o confere).
 */
export const providerLabel = (id: string, name?: string): string => name ?? (isCustomProvider(id) ? "API personalizada" : isMachineProvider(id) ? "Computador" : id);

/** O retrato de uma API personalizada, igual ao de um provedor do catalogo. O padrao e o primeiro modelo da lista. */
export function customProviderSnapshot({ id, name, models }: CustomProvider): ProviderSnapshot {
  return {
    id,
    name,
    defaultModel: models[0]?.id ?? "",
    models: models.map((model) => ({ id: model.id, name: model.name, efforts: model.reasoning ? [...CUSTOM_REASONING_EFFORTS] : [] })),
  };
}

/**
 * O catalogo de uma pessoa: o que o worker publicou, igual para todos, as APIs e os computadores dela, em ordem de nome. `undefined`
 * enquanto nada foi publicado, como antes. O publicado vale sobre uma API de mesmo id, que a criacao nao deixa existir.
 */
export function personCatalog(
  published: readonly ProviderSnapshot[] | undefined,
  custom: readonly CustomProvider[],
  machines: readonly MachineProvider[] = [],
): ProviderSnapshot[] | undefined {
  if (!published) return undefined;
  const taken = new Set(published.map((provider) => provider.id));
  const own = [...custom.filter((provider) => !taken.has(provider.id)).map(customProviderSnapshot), ...machines.map(machineProviderSnapshot)];
  if (own.length === 0) return [...published];
  return [...published, ...own].sort((left, right) => left.name.localeCompare(right.name, "pt-BR"));
}
