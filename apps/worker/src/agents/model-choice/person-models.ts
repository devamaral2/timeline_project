import {
  type CustomProviderDefinition,
  decideModel,
  isCustomProviderId,
  MODEL_KEY_MISSING_CODE,
  MODEL_RETIRED_CODE,
  type ModelChoice,
  type ModelDecision,
  type ModelSelection,
  type ModelStateSources,
  ModelUnavailableError,
  providerKeyStates,
  readModelState,
  providerLabel,
  providerSettingsPlace,
  REMOVED_PROVIDER_NAME,
  type ResolvedModel,
  resolveProviderModel,
  type ResolveProviderModelOptions,
  RunFailedError,
  withCustomProviders,
} from "@repo/agents";
import type { AgentsStore } from "@repo/agents/store";
import { type PersonAgent, readPersonAgents } from "@repo/domain";
import { SqliteCustomProviderStore, SqliteModelPreferenceStore, SqlitePersonAgentStore, SqliteVaultKeyStore } from "@repo/domain/persistence";
import type { SqliteDatabase } from "@repo/sqlite";
import type { RunKeys } from "../run-keys/run-keys";

/**
 * O modelo das chamadas feitas em nome de uma pessoa (spec #434): o que `decideModel` escolhe, chamado pelo pi com a chave
 * dela. Nada aqui le chave de provedor nem modelo do ambiente.
 */
export interface PersonModels {
  /** A decisao de uma execucao da pessoa: o modelo do agente, senao a escolha da conversa, senao o padrao dela. */
  decide(userId: string, conversation: ModelChoice | undefined, agent?: ModelChoice): Promise<ModelDecision>;
  /** O Verificador ou o Subagente como a pessoa o deixou (spec #509); `undefined` quando ela o removeu. */
  backstage(userId: string, kind: "checker" | "helper"): Promise<PersonAgent | undefined>;
  /** O modelo do pi com a chave da pessoa, pela porta da execucao. Sem chave, ou fora do catalogo, `RunFailedError` com o `code`. */
  resolve(selection: ModelSelection, keys: RunKeys): Promise<ResolvedModel>;
}

/** O estado para decidir o modelo, mais os agentes da pessoa que trabalham por tras e os provedores que ela acrescentou. */
export interface PersonModelSources extends ModelStateSources {
  /** O provedor que esta pessoa acrescentou (ADR 0098), com o endereco; `undefined` quando nao e dela ou ja foi removido. */
  customProvider(userId: string, id: string): Promise<CustomProviderDefinition | undefined>;
  agents(userId: string): Promise<readonly PersonAgent[]>;
}

export function modelStateSources(store: Pick<AgentsStore, "providerCatalog">, appDatabase: SqliteDatabase): PersonModelSources {
  const vault = new SqliteVaultKeyStore(appDatabase);
  const people = new SqlitePersonAgentStore(appDatabase);
  const custom = new SqliteCustomProviderStore(appDatabase);
  return {
    agents: async (userId) => (await readPersonAgents(people, userId)).agents,
    catalog: async (userId) => {
      const [published, own] = await Promise.all([store.providerCatalog.read(), custom.list(userId)]);
      return withCustomProviders(published, own);
    },
    customProvider: (userId, id) => custom.find(userId, id),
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
  const [catalog = [], keys] = await Promise.all([sources.catalog(userId), sources.keys(userId)]);
  return providerKeyStates(catalog, keys).connected.length > 0;
}

const retired = (model: string, provider: string) =>
  new RunFailedError(`${MODEL_RETIRED_CODE}: O modelo ${model} (${provider}) não está mais disponível. Escolha outro em Configurações → Agentes.`, false);

export interface PersonModelsOptions {
  /** So dos testes: o modelo roteirizado, que recebe a chave como o pi a receberia. */
  resolveProvider?: (selection: ModelSelection, options: ResolveProviderModelOptions) => Promise<ResolvedModel>;
}

export function createPersonModels(sources: PersonModelSources, options: PersonModelsOptions = {}): PersonModels {
  const resolveProvider = options.resolveProvider ?? resolveProviderModel;
  return {
    async decide(userId, conversation, agent) {
      const state = await readModelState(sources, userId);
      return decideModel({ ...state, conversation, agent });
    },
    async backstage(userId, kind) {
      return (await sources.agents(userId)).find((agent) => agent.kind === kind);
    },
    async resolve(selection, keys) {
      const { provider: id } = selection;
      // O endereco sai da linha da dona da execucao, nunca do pedido.
      const custom = isCustomProviderId(id) ? await sources.customProvider(keys.userId, id) : undefined;
      if (isCustomProviderId(id) && !custom) throw retired(selection.model, REMOVED_PROVIDER_NAME);
      const name = providerLabel(id, custom?.name ?? (await sources.catalog(keys.userId))?.find((item) => item.id === id)?.name);
      const apiKey = await keys.get(selection.provider, { modelProvider: name });
      // A chave pode ter sido apagada entre a decisao e a chamada.
      if (!apiKey) {
        throw new RunFailedError(`${MODEL_KEY_MISSING_CODE}: Falta a chave do provedor ${name}. Salve a chave em ${providerSettingsPlace(id)}.`, false);
      }
      try {
        return await resolveProvider(selection, { apiKey, custom, onKeyRefused: () => keys.refused(selection.provider), onNoCredit: () => keys.noCredit(selection.provider) });
      } catch (error) {
        if (error instanceof ModelUnavailableError) {
          throw retired(selection.model, name);
        }
        throw error;
      }
    },
  };
}
