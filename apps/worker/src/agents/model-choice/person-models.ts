import {
  decideModel,
  MODEL_KEY_MISSING_CODE,
  MODEL_RETIRED_CODE,
  type ModelChoice,
  type ModelDecision,
  type ModelSelection,
  type ModelStateSources,
  ModelUnavailableError,
  providerKeyStates,
  readModelState,
  type ResolvedModel,
  resolveProviderModel,
  type ResolveProviderModelOptions,
  RunFailedError,
} from "@repo/agents";
import type { AgentsStore } from "@repo/agents/store";
import { SqliteModelPreferenceStore, SqliteVaultKeyStore } from "@repo/domain/persistence";
import type { SqliteDatabase } from "@repo/sqlite";
import type { RunKeys } from "../run-keys/run-keys";

/**
 * O modelo das chamadas feitas em nome de uma pessoa (spec #434): o que `decideModel` escolhe, chamado pelo pi com a chave
 * dela. Nada aqui le chave de provedor nem modelo do ambiente.
 */
export interface PersonModels {
  /** A decisao de uma execucao da pessoa: o modelo do agente, senao a escolha da conversa, senao o padrao dela. */
  decide(userId: string, conversation: ModelChoice | undefined, agent?: ModelChoice): Promise<ModelDecision>;
  /** O modelo do pi com a chave da pessoa, pela porta da execucao. Sem chave, ou fora do catalogo, `RunFailedError` com o `code`. */
  resolve(selection: ModelSelection, keys: RunKeys): Promise<ResolvedModel>;
}

export function modelStateSources(store: Pick<AgentsStore, "providerCatalog">, appDatabase: SqliteDatabase): ModelStateSources {
  const vault = new SqliteVaultKeyStore(appDatabase);
  return {
    catalog: () => store.providerCatalog.read(),
    keys: (userId) => vault.list(userId),
    preferences: new SqliteModelPreferenceStore(appDatabase),
  };
}

/**
 * A pessoa tem uma chave de provedor de modelo que o catalogo conhece, aceita e em vigor (a mesma regra da decisao). A chave
 * de um servico (Exa, GitHub...), a recusada e a ainda em conferencia nao contam: quem so tem elas fica no uso gratis, que o
 * saldo limita (#491).
 */
export async function hasUsableProviderKey(sources: Pick<ModelStateSources, "catalog" | "keys">, userId: string): Promise<boolean> {
  const [catalog = [], keys] = await Promise.all([sources.catalog(), sources.keys(userId)]);
  return providerKeyStates(catalog, keys).connected.length > 0;
}

export interface PersonModelsOptions {
  /** So dos testes: o modelo roteirizado, que recebe a chave como o pi a receberia. */
  resolveProvider?: (selection: ModelSelection, options: ResolveProviderModelOptions) => Promise<ResolvedModel>;
}

export function createPersonModels(sources: ModelStateSources, options: PersonModelsOptions = {}): PersonModels {
  const resolveProvider = options.resolveProvider ?? resolveProviderModel;
  return {
    async decide(userId, conversation, agent) {
      const state = await readModelState(sources, userId);
      return decideModel({ ...state, conversation, agent });
    },
    async resolve(selection, keys) {
      const provider = (await sources.catalog())?.find((item) => item.id === selection.provider);
      const name = provider?.name ?? selection.provider;
      const apiKey = await keys.get(selection.provider, { modelProvider: name });
      // A chave pode ter sido apagada entre a decisao e a chamada.
      if (!apiKey) {
        throw new RunFailedError(`${MODEL_KEY_MISSING_CODE}: Falta a chave do provedor ${name}. Salve a chave em Configurações → Provedores.`, false);
      }
      try {
        return await resolveProvider(selection, { apiKey, onKeyRefused: () => keys.refused(selection.provider) });
      } catch (error) {
        if (error instanceof ModelUnavailableError) {
          throw new RunFailedError(`${MODEL_RETIRED_CODE}: O modelo ${selection.model} (${name}) não está mais disponível. Escolha outro em Configurações → Provedores.`, false);
        }
        throw error;
      }
    },
  };
}
