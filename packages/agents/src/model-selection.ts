import { resolveBuiltinModel, ModelUnavailableError, type ModelSelection, type ResolvedModel } from "./builtin-model";
import {
  isCatalogProvider,
  selectionProblem,
  type ModelChoice,
  type ModelEffort,
  type ModelLists,
  type ProviderKeys,
} from "./model-catalog";

/** O modelo pronto para chamar e o esforco que o usuario escolheu (`completeStructured({ model, effort })`). */
export interface ResolvedChoice extends ResolvedModel {
  effort: ModelEffort;
}

export interface ResolveChoiceOptions {
  /**
   * Com `keys` e `lists`, a escolha precisa constar do catalogo do ambiente (o que `selectionProblem` confere): e o
   * que a API e o worker fazem com a escolha vinda de um pedido. Sem eles, vale o que o pi conhece.
   */
  keys?: ProviderKeys;
  lists?: ModelLists;
}

/**
 * A escolha do seletor (provedor, modelo, esforco) no modelo do pi. So o worker carrega isto: o pi e carregado por
 * `import()`. O `claude_code` nao passa por aqui (e o `ClaudeCodeAgent`, nao o pi); um provedor fora do catalogo e
 * recusado com a razao. Uma falha e sempre `ModelUnavailableError`: repetir nao muda nada.
 */
export async function resolveModelChoice(choice: ModelChoice, options: ResolveChoiceOptions = {}): Promise<ResolvedChoice> {
  if (!isCatalogProvider(choice.provider)) {
    throw new ModelUnavailableError(`The provider "${choice.provider}" is not served by the pi catalog (anthropic, openai, openrouter)`);
  }
  if (options.keys && options.lists) {
    const problem = await selectionProblem(choice, options.keys, options.lists);
    if (problem) throw new ModelUnavailableError(problem);
  }
  const resolved = await resolveBuiltinModel(
    { provider: choice.provider, model: choice.model },
    { unlistedOpenRouter: options.lists !== undefined },
  );
  return { ...resolved, effort: choice.effort };
}

/** `AGENT_LLM_PROVIDER` e `AGENT_LLM_MODEL`: a escolha fixa do ambiente do worker; faltando um deles, nao ha escolha. */
export function modelSelectionFromEnv(env: Readonly<Record<string, string | undefined>>): ModelSelection | undefined {
  const provider = env.AGENT_LLM_PROVIDER;
  const model = env.AGENT_LLM_MODEL;
  return provider && model ? { provider, model } : undefined;
}
