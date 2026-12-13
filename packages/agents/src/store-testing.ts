import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentsStore } from "./agents-store";
import { openAgentsDatabase, openUpToDateAgentsDatabase } from "./database";
import type { StoreOptions } from "./store-context";

/**
 * O `agents.db` dos testes sem o pi: a API os importa (`@repo/agents/store/testing`) como importa o store. O resto de
 * `@repo/agents/testing` (o provedor roteirizado) carrega o pi e e so do worker.
 */

export interface TempAgentsStore {
  readonly store: AgentsStore;
  /** Fecha o banco e apaga a pasta temporaria. */
  cleanup(): void;
}

/** Um `agents.db` de verdade num arquivo temporario, com o relogio e as opcoes que o teste move; sem espera entre as tentativas. */
export function openTempAgentsStore(options: StoreOptions = {}): TempAgentsStore {
  const dir = mkdtempSync(join(tmpdir(), "agents-store-"));
  const store = new AgentsStore(openAgentsDatabase(join(dir, "agents.sqlite")), { retryDelayMs: () => 0, ...options });
  return {
    store,
    cleanup() {
      store.database.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export interface AgentsStoreOpener {
  /** Abre outro `AgentsStore` sobre o mesmo arquivo, como o worker o abre: de fora do processo que o hospeda. */
  open(options?: StoreOptions): AgentsStore;
  /** Fecha todos os que `open` abriu; chamar no `afterEach`. */
  closeAll(): void;
}

/** Abre, de fora, os stores de um `agents.db` que ja existe (o da costura API-worker), lembrando de fecha-los. */
export function createAgentsStoreOpener(path: () => string): AgentsStoreOpener {
  const opened: AgentsStore[] = [];
  return {
    open(options = {}) {
      const store = new AgentsStore(openUpToDateAgentsDatabase(path()), options);
      opened.push(store);
      return store;
    },
    closeAll() {
      for (const store of opened.splice(0)) store.database.close();
    },
  };
}
