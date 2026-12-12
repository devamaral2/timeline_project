import { RunFailedError, type ModelChoice } from "@repo/agents";
import type { ModelProvider, TurnContext, TurnOutcome } from "../destination";

/** Sem escolha do usuario e sem o padrao do ambiente, o modo modelo nao tem a quem perguntar. */
export const NO_MODEL_CHOICE =
  "O modo modelo está desligado neste ambiente: o pedido não trouxe modelo e o worker não tem um padrão. Defina AGENT_LLM_PROVIDER e AGENT_LLM_MODEL (com a chave do provedor) no ambiente do worker";

const PROVIDERS: readonly string[] = ["anthropic", "openai", "openrouter", "claude_code"] satisfies ModelProvider[];

/** O provedor da escolha como o vocabulario do produto o conhece; outro id e uma escolha que o seletor nunca oferece. */
export function providerOf(choice: ModelChoice): ModelProvider {
  if (!PROVIDERS.includes(choice.provider)) {
    throw new RunFailedError(`The model provider "${choice.provider}" is not one the model mode serves`, false);
  }
  return choice.provider as ModelProvider;
}

/**
 * O modo modelo com uma escolha dada: entrega o turno ao `ProviderTurn` do provedor dela (o pi para anthropic, openai e
 * openrouter; o `claude_code` e de outro arquivo). A conversa anterior vai como texto, a mesma para qualquer provedor.
 */
export async function runModelMode(ctx: TurnContext, choice: ModelChoice | undefined): Promise<TurnOutcome> {
  if (!choice) throw new RunFailedError(NO_MODEL_CHOICE, false);
  const providerTurn = ctx.providers.require(providerOf(choice));
  const history = await ctx.history();
  return providerTurn.run(ctx, { choice, prompt: ctx.turn.text, history });
}
