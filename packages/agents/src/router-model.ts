/**
 * O modelo do roteador que a pessoa pode escolher (spec #434, ticket #481), no lugar do modelo do app (`FREE_MODEL`). Vale
 * tambem para o caminho rapido do banco; o modelo da conferencia de conteudo externo e outra escolha, a do Verificador.
 *
 * **So o OpenRouter.** O texto da pessoa vai a ele com as mesmas exigencias do modelo do app
 * (`provider.data_collection: "deny"`, `zdr: true`, `require_parameters: true`), que so ele deixa pedir em cada chamada; um
 * provedor que nao as garante por requisicao e recusado na gravacao. Que o modelo responda pelo formato pedido nao se
 * confere aqui: se nao responder, o pedido segue para o agente geral com o motivo gravado.
 */
import { DEFAULT_EFFORT } from "./model-catalog";
import { type DecisionProvider, decideModel, modelDecisionFailure } from "./model-decision";

export const ROUTER_MODEL_PROVIDER = "openrouter";
export const MODEL_PRIVACY_CODE = "model_privacy_unsupported";

export interface RouterModelChoice {
  provider: string;
  model: string;
}

/** `app`: sem escolha; os outros dizem o estado da escolha agora. */
export type RouterModelState = "app" | "ready" | "missing_key" | "refused" | "retired";

interface KeyStates {
  connected: readonly string[];
  refused?: readonly string[];
  catalog: readonly DecisionProvider[];
}

/** A escolha como `decideModel` a le: o roteador nao raciocina, entao o esforco nao conta. */
const decide = (choice: RouterModelChoice, { connected, refused, catalog }: KeyStates) =>
  decideModel({ default: { provider: choice.provider, model: choice.model, effort: DEFAULT_EFFORT }, connected, refused, catalog });

/** Por que a escolha nao pode ser gravada; `undefined` quando pode. */
export function routerModelProblem(choice: RouterModelChoice, keys: KeyStates): { code: string; message: string } | undefined {
  if (choice.provider !== ROUTER_MODEL_PROVIDER) {
    const name = keys.catalog.find((provider) => provider.id === choice.provider)?.name ?? "escolhido";
    return {
      code: MODEL_PRIVACY_CODE,
      message: `O provedor ${name} não deixa exigir, em cada pedido, que nada seja guardado nem usado para treino. Para o roteador, escolha um modelo do OpenRouter.`,
    };
  }
  return modelDecisionFailure(decide(choice, keys));
}

export function routerModelStatus(input: KeyStates & { choice: RouterModelChoice | undefined }): RouterModelState {
  if (!input.choice) return "app";
  const decision = decide(input.choice, input);
  if (decision.ok) return "ready";
  // Um computador nunca e o roteador (`routerModelProblem`): sem provedor do catalogo, a escolha saiu da lista.
  if (decision.reason === "offline") return "retired";
  return decision.reason === "not_configured" ? "app" : decision.reason;
}
