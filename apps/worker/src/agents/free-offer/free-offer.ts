import type { FreeUsageSettings } from "@repo/agents/catalog";
import type { AgentsStore } from "@repo/agents/store";
import type { LogSink } from "@repo/runtime";
import type { WorkerFeature } from "../../runtime/worker-runtime";

export interface FreeOfferFeatureOptions {
  store: AgentsStore;
  /** O que o worker leu de `FREE_MODEL` e `FREE_REQUEST_LIMIT`; `undefined` quando o uso gratis esta desligado neste ambiente. */
  settings: FreeUsageSettings | undefined;
  logger: LogSink;
}

/**
 * Grava no `agents.db`, a cada subida, a oferta do uso gratis (ADR 0071): e dali que a API, que nao le essas variaveis, tira o
 * modelo e o limite. Sem oferta, apaga o valor antigo: um worker reiniciado sem o limite desliga o uso gratis. Uma falha nao
 * derruba o worker: fica o que ja estava gravado.
 */
export function createFreeOfferFeature({ store, settings, logger }: FreeOfferFeatureOptions): WorkerFeature {
  return {
    name: "free-offer",
    async start() {
      try {
        await store.freeOffer.publish(settings);
      } catch (error) {
        logger.error(`A oferta do uso gratis nao foi gravada: ${error instanceof Error ? error.message : String(error)}`);
      }
    },
    async stop() {},
  };
}
