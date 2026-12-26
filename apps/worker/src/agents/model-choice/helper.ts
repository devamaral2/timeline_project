/**
 * O Subagente da pessoa (spec #509): o modelo e o "Como trabalhar" dele valem em todo lugar onde um agente delega (o papel e a
 * tarefa agendada; a conversa com o Gmail nao delega, ADR 0049), e e aqui, so aqui, que se decidem. Removido ou sem modelo proprio, segue o modelo
 * de quem o chamou. O modelo proprio roda com a chave da pessoa, sem passo do pedido gratis; o que nao da para usar encerra a
 * execucao com o nome dele, em vez de o agente seguir com outro.
 */
import { type AgentCapability, createSubAgentCapability, MODEL_RETIRED_CODE, RunFailedError, streamAtEffort, type SubAgentModel } from "@repo/agents";
import { HELPER_PROVIDER_REFUSAL, helperRunsOn } from "@repo/contracts";
import type { ModelNoCreditError, RunKeys, VaultKeyRefusedError } from "../run-keys/run-keys";
import { cleanForModel } from "../sensitive-data/sensitive-data";
import { agentModelFailure, namingAgent } from "./agent-model";
import type { PersonModels } from "./person-models";

export interface Helper {
  /** Aborta, com o motivo, quando o modelo proprio do Subagente nao da para usar: quem roda o laco o junta ao sinal da execucao. */
  readonly signal: AbortSignal;
  /** O sub-agente de um agente que roda com `caller`: delega pesquisa nas capabilities dadas, que sao tudo o que ele alcanca. */
  capability(caller: SubAgentModel, capabilities: readonly AgentCapability[]): AgentCapability;
}

export function createHelper({ models, userId, keys }: { models: PersonModels; userId: string; keys: RunKeys }): Helper {
  const failed = new AbortController();

  async function resolve(caller: SubAgentModel): Promise<SubAgentModel> {
    const helper = await models.backstage(userId, "helper");
    if (!helper) return caller;
    const how = cleanForModel(helper.how);
    const instructions = how ? { instructions: `Você ajuda outro agente numa tarefa. Como trabalhar, nas palavras da pessoa:\n\n${how}` } : {};
    const wanted = helper.model;
    if (!wanted) return { model: caller.model, streamFn: caller.streamFn, ...instructions };
    try {
      if (!helperRunsOn(wanted.provider)) {
        throw namingAgent(new RunFailedError(`${MODEL_RETIRED_CODE}: ${HELPER_PROVIDER_REFUSAL}`, false), helper.name);
      }
      const failure = agentModelFailure(helper.name, await models.decide(userId, undefined, wanted));
      if (failure) throw failure;
      // Recusada no meio da chamada, o erro que derruba a execucao e este mesmo objeto: ele ganha o nome do Subagente aqui.
      const named: RunKeys = {
        ...keys,
        refused: async (service) => namingAgent(await keys.refused(service), helper.name) as VaultKeyRefusedError | undefined,
        noCredit: (service) => namingAgent(keys.noCredit(service), helper.name) as ModelNoCreditError,
      };
      const resolved = await models.resolve({ provider: wanted.provider, model: wanted.model }, named).catch((error: unknown) => {
        throw namingAgent(error, helper.name);
      });
      return { model: resolved.model, streamFn: await streamAtEffort({ ...resolved, effort: wanted.effort }), ...instructions };
    } catch (error) {
      if (error instanceof RunFailedError) failed.abort(error);
      throw error;
    }
  }

  return {
    signal: failed.signal,
    capability: (caller, capabilities) =>
      createSubAgentCapability({ resolve: () => resolve(caller), capabilities, allow: capabilities.map((capability) => capability.name) }),
  };
}
