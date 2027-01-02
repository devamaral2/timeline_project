import {
  checkProviderKey,
  decideModel,
  MODEL_KEY_MISSING_CODE,
  MODEL_RETIRED_CODE,
  type ModelChoice,
  type ModelDecision,
  type ModelSelection,
  type ModelStateSources,
  ModelUnavailableError,
  personCatalog,
  type ProviderKeyCheck,
  providerKeyStates,
  providerLabel,
  readModelState,
  type ResolvedModel,
  resolveProviderModel,
  type ResolveProviderModelOptions,
  RunFailedError,
} from "@repo/agents";
import type { AgentsStore } from "@repo/agents/store";
import { machineOfProvider } from "@repo/contracts";
import { isCustomProviderId } from "@repo/contracts/providers";
import { type CustomProviderRecord, listMachines, type PersonAgent, readPersonAgents } from "@repo/domain";
import { SqliteCustomProviderStore, SqliteMachineStore, SqliteModelPreferenceStore, SqlitePersonAgentStore, SqliteVaultKeyStore } from "@repo/domain/persistence";
import type { SqliteDatabase } from "@repo/sqlite";
import { createMachineModel, type MachineGenerations } from "../machine-models/machine-model";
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

/** O estado para decidir o modelo, mais os agentes da pessoa que trabalham por tras. */
export interface PersonModelSources extends ModelStateSources {
  agents(userId: string): Promise<readonly PersonAgent[]>;
  /** A API personalizada da pessoa com este id (ADR 0098); `undefined` para um provedor do catalogo ou uma API de outra pessoa. */
  customProvider(userId: string, id: string): Promise<CustomProviderRecord | undefined>;
  /** A fila por onde o worker pede uma resposta a um modelo do computador da pessoa (ADR 0107). */
  generations: MachineGenerations;
}

export function modelStateSources(store: Pick<AgentsStore, "providerCatalog" | "machineGenerations">, appDatabase: SqliteDatabase): PersonModelSources {
  const vault = new SqliteVaultKeyStore(appDatabase);
  const people = new SqlitePersonAgentStore(appDatabase);
  const custom = new SqliteCustomProviderStore(appDatabase);
  const machines = new SqliteMachineStore(appDatabase);
  return {
    generations: store.machineGenerations,
    agents: async (userId) => (await readPersonAgents(people, userId)).agents,
    catalog: async (userId) => personCatalog(await store.providerCatalog.read(), await custom.list(userId), await listMachines(machines, userId, new Date())),
    customProvider: async (userId, id) => (isCustomProviderId(id) ? custom.get(userId, id) : undefined),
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

/**
 * A conferencia da chave de um provedor de modelo, com a pessoa da linha: a chave de uma API personalizada so vai ao endereco que a
 * propria dona cadastrou. Sem o cadastro (a API foi removida enquanto a chave esperava), nao vai a lugar nenhum.
 */
export function createPersonKeyCheck(appDatabase: SqliteDatabase, check: typeof checkProviderKey = checkProviderKey) {
  const store = new SqliteCustomProviderStore(appDatabase);
  return async (name: string, value: string, userId: string): Promise<ProviderKeyCheck> => {
    if (!isCustomProviderId(name)) return check(name, value);
    const custom = await store.get(userId, name);
    return custom ? check(name, value, { custom }) : "unreachable";
  };
}

const retired = (model: string, provider: string): RunFailedError =>
  new RunFailedError(`${MODEL_RETIRED_CODE}: O modelo ${model} (${provider}) não está mais disponível. Escolha outro em Configurações → Agentes.`, false);

/** Com a exigencia ligada e nenhum provedor que a atenda: repetir nao muda, e o modelo nunca e chamado sem ela. */
const noPrivateProvider = (model: string): RunFailedError =>
  new RunFailedError(`${MODEL_RETIRED_CODE}: O OpenRouter não tem agora, para o modelo ${model}, um provedor que não colete dados. Escolha outro modelo, desligue “Não coletar meus dados” ou confira a privacidade da sua conta no OpenRouter.`, false);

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
      const provider = (await sources.catalog(keys.userId))?.find((item) => item.id === selection.provider);
      const name = providerLabel(selection.provider, provider?.name);
      const machineId = machineOfProvider(selection.provider);
      if (machineId) {
        const model = provider?.models.find((item) => item.id === selection.model);
        if (!model) throw retired(selection.model, name);
        return createMachineModel({ generations: sources.generations, keys, machineId, machineName: name, model: { id: model.id, name: model.name ?? model.id } });
      }
      const apiKey = await keys.get(selection.provider, { modelProvider: name });
      // A chave pode ter sido apagada entre a decisao e a chamada.
      if (!apiKey) {
        throw new RunFailedError(`${MODEL_KEY_MISSING_CODE}: Falta a chave do provedor ${name}. Salve a chave em Configurações → Provedores.`, false);
      }
      try {
        const custom = await sources.customProvider(keys.userId, selection.provider);
        const modelName = provider?.models.find((item) => item.id === selection.model)?.name ?? selection.model;
        return await resolveProvider(selection, {
          apiKey,
          custom,
          onKeyRefused: () => keys.refused(selection.provider),
          onNoCredit: () => keys.noCredit(selection.provider),
          onDataPolicy: () => keys.lost(noPrivateProvider(modelName)),
        });
      } catch (error) {
        if (error instanceof ModelUnavailableError) throw retired(selection.model, name);
        throw error;
      }
    },
  };
}
