/**
 * Os provedores que a pessoa acrescenta com o endereco dela (ADR 0098), vistos pela decisao de modelo. Sem o pi, o banco nem o
 * dominio: a API e o worker usam a mesma copia. O provedor do pi sai de `custom-provider.ts`, so no worker.
 */

/** O mesmo comeco de `@repo/contracts`, que este pacote nao importa; um teste da API confere que as duas copias dizem o mesmo. */
export const CUSTOM_PROVIDER_PREFIX = "custom-";
export const isCustomProviderId = (id: string): boolean => id.startsWith(CUSTOM_PROVIDER_PREFIX);

export interface CustomProviderDefinition {
  id: string;
  name: string;
  /** Conferido ao salvar e de novo, no nome e nos enderecos que ele resolve, a cada pedido (`public-fetch.ts`). */
  baseUrl: string;
  models: readonly { id: string; name: string }[];
}

/** Como aparece o provedor que a pessoa ja removeu: o id dele nao diz nada a ninguem. */
export const REMOVED_PROVIDER_NAME = "provedor removido";

/** O nome para um texto: o do provedor, senao o id do catalogo, que e legivel. */
export const providerLabel = (id: string, name: string | undefined): string => name ?? (isCustomProviderId(id) ? REMOVED_PROVIDER_NAME : id);

/** Onde a pessoa mexe na chave deste provedor. */
export const providerSettingsPlace = (id: string): string => `Configurações → ${isCustomProviderId(id) ? "Conexões" : "Provedores"}`;

/**
 * O catalogo publicado com os provedores da pessoa no fim. Continua `undefined` antes de o worker publicar: "ainda nao sei" nao
 * pode virar "nao existe". Nenhum modelo deles declara nivel de esforco, porque o endereco nao diz quais aceita.
 */
export function withCustomProviders<P extends { id: string }>(published: readonly P[] | undefined, custom: readonly CustomProviderDefinition[]) {
  return published && [
    ...published,
    ...custom.map(({ id, name, models }) => ({ id, name, defaultModel: models[0]?.id ?? "", models: models.map((model) => ({ ...model, efforts: [] })) })),
  ];
}
