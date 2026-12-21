import {
  decideModel,
  DEFAULT_EFFORT,
  type ModelChoice,
  type ModelSelection,
  ModelUnavailableError,
  type ResolvedModel,
  RunFailedError,
} from "@repo/agents";
import type { PersonModels } from "./person-models";

/**
 * SO PARA TESTES: quem decide e resolve sem catalogo nem vault, para as suites que roteirizam o modelo. `provider` e `model`
 * sao o padrao de qualquer pessoa (sem eles, ninguem tem padrao) e toda escolha vale como ligada. A decisao continua sendo a
 * de `decideModel`; o caminho com catalogo, chave e padrao de verdade e o de `createPersonModels`.
 */
export function fixedModels(options: { provider?: string; model?: string; resolveModel?: (selection: ModelSelection) => Promise<ResolvedModel> }): PersonModels {
  const personDefault: ModelChoice | undefined =
    options.provider && options.model ? { provider: options.provider, model: options.model, effort: DEFAULT_EFFORT } : undefined;
  return {
    async decide(_userId, conversation) {
      const choices = [conversation, personDefault].filter((choice): choice is ModelChoice => choice !== undefined);
      const catalog = choices.map((choice) => ({
        id: choice.provider,
        models: choices.filter((other) => other.provider === choice.provider).map((other) => ({ id: other.model })),
      }));
      return decideModel({ conversation, default: personDefault, connected: choices.map((choice) => choice.provider), catalog });
    },
    async resolve(selection) {
      if (!options.resolveModel) throw new RunFailedError("The test has no model to resolve", false);
      try {
        return await options.resolveModel(selection);
      } catch (error) {
        if (error instanceof ModelUnavailableError) throw new RunFailedError(error.message, false);
        throw error;
      }
    },
  };
}
