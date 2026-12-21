import { createHash } from "node:crypto";
import { type CatalogCache, ComposioConnectionsGateway, type ConnectionsGateway, createCatalogCache } from "@repo/connections";

/** O gateway do Composio com a chave dada, em nome de uma pessoa. */
export type PersonGateways = (userId: string, apiKey: string) => ConnectionsGateway;

/**
 * Um gateway por chamada, com a chave da pessoa, que nao sobrevive ao uso, e um cache de catalogo por pessoa, que so guarda o
 * que o Composio devolveu. Trocada a chave (outro projeto), o cache dela recomeca.
 */
export function createPersonGateways(
  create: (apiKey: string, cache: CatalogCache) => ConnectionsGateway = (apiKey, cache) => new ComposioConnectionsGateway(apiKey, { cache }),
): PersonGateways {
  const catalogs = new Map<string, { fingerprint: string; cache: CatalogCache }>();
  return (userId, apiKey) => {
    const fingerprint = createHash("sha256").update(apiKey).digest("hex");
    let catalog = catalogs.get(userId);
    if (catalog?.fingerprint !== fingerprint) {
      catalog = { fingerprint, cache: createCatalogCache() };
      catalogs.set(userId, catalog);
    }
    return create(apiKey, catalog.cache);
  };
}
