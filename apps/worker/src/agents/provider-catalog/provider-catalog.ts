import { providerSnapshot } from "@repo/agents";
import type { AgentsStore, ProviderSnapshot } from "@repo/agents/store";
import type { LogSink } from "@repo/runtime";
import type { WorkerFeature } from "../../runtime/worker-runtime";

export interface ProviderCatalogFeatureOptions {
  store: AgentsStore;
  logger: LogSink;
  /** So dos testes: de onde vem o retrato. */
  snapshot?: () => Promise<ProviderSnapshot[]>;
}

/**
 * Publica no `agents.db`, a cada subida, o retrato dos provedores do pi instalado (spec #434): e dele que a API, que nao
 * carrega o pi, tira a lista. Uma falha nao derruba o worker: fica o retrato da subida anterior, se houver.
 */
export function createProviderCatalogFeature({ store, logger, snapshot = providerSnapshot }: ProviderCatalogFeatureOptions): WorkerFeature {
  return {
    name: "provider-catalog",
    async start() {
      try {
        await store.providerCatalog.publish(await snapshot());
      } catch (error) {
        logger.error(`O catalogo de provedores nao foi publicado: ${error instanceof Error ? error.message : String(error)}`);
      }
    },
    async stop() {},
  };
}
