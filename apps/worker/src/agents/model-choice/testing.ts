import type { PersonAgent } from "@repo/domain";
import {
  DEFAULT_EFFORT,
  decideModel,
  MODEL_RETIRED_CODE,
  type ModelChoice,
  type ModelSelection,
  ModelUnavailableError,
  type ResolvedModel,
  RunFailedError,
} from "@repo/agents";
import { Logger } from "@repo/runtime";
import { fakeContentModel } from "../injection-guard/testing";
import { createRunKeys } from "../run-keys/run-keys";
import type { PersonModels } from "./person-models";
import type { PersonRunOptions } from "./person-run";

/**
 * SO PARA TESTES: quem decide e resolve sem catalogo nem vault, para as suites que roteirizam o modelo. `provider` e `model`
 * sao o padrao de qualquer pessoa (sem eles, ninguem tem padrao) e toda escolha vale como ligada. A decisao continua sendo a
 * de `decideModel`; o caminho com catalogo, chave e padrao de verdade e o de `createPersonModels`.
 */
export function fixedModels(options: { provider?: string; model?: string; resolveModel?: (selection: ModelSelection) => Promise<ResolvedModel> }): PersonModels {
  const personDefault: ModelChoice | undefined =
    options.provider && options.model ? { provider: options.provider, model: options.model, effort: DEFAULT_EFFORT } : undefined;
  return {
    // Sem Verificador nem Subagente proprios: valem o modelo do app e o de quem delega.
    async backstage() {
      return undefined;
    },
    async decide(_userId, conversation, agent) {
      const choices = [agent, conversation, personDefault].filter((choice): choice is ModelChoice => choice !== undefined);
      const catalog = choices.map((choice) => ({
        id: choice.provider,
        models: choices.filter((other) => other.provider === choice.provider).map((other) => ({ id: other.model })),
      }));
      return decideModel({ agent, conversation, default: personDefault, connected: choices.map((choice) => choice.provider), catalog });
    },
    async resolve(selection) {
      if (!options.resolveModel) throw new RunFailedError("The test has no model to resolve", false);
      try {
        return await options.resolveModel(selection);
      } catch (error) {
        // O mesmo `code` que o caminho de producao da a um modelo que o catalogo nao roda.
        if (error instanceof ModelUnavailableError) throw new RunFailedError(`${MODEL_RETIRED_CODE}: ${error.message}`, false);
        throw error;
      }
    },
  };
}

/**
 * SO PARA TESTES: o que um handler sozinho precisa, com `fixedModels`, uma porta de chaves sem nenhuma chave salva e o modelo de
 * mentira da conferencia de conteudo (`fakeContentModel`: responde sim so ao que traz a marca de ataque).
 */
export function fixedPerson(options: Parameters<typeof fixedModels>[0]): PersonRunOptions {
  const none = { findUsable: async () => undefined, list: async () => [], refuseCurrent: async () => false };
  return { models: fixedModels(options), openKeys: createRunKeys({ store: none, logger: new Logger("test") }), freeModel: fakeContentModel() };
}

/** `models` com o Verificador ou o Subagente que o teste diz que a pessoa tem. */
export function withBackstage(models: PersonModels, agents: Partial<Record<"checker" | "helper", Partial<Pick<PersonAgent, "name" | "how" | "model">>>>): PersonModels {
  return {
    ...models,
    async backstage(_userId, kind) {
      const found = agents[kind];
      return found ? { id: kind, kind, origin: kind, name: kind, icon: "bot", access: null, features: null, programs: null, skills: [], when: "", how: "", model: null, ...found } : undefined;
    },
  };
}
