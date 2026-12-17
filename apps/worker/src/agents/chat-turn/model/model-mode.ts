import { RunFailedError, type ModelChoice } from "@repo/agents";
import { hasEmailCommand, withoutEmailCommand } from "../commands";
import { NO_MODEL_CONFIGURED } from "../../structured-completion/structured-completion";
import type { ModelProvider, TurnContext, TurnOutcome } from "../destination";

/** A recusa do `/email` no Claude Code: o comando so liga o Gmail nos modelos do pi. */
export const EMAIL_NOT_IN_CLAUDE_CODE =
  "O /email liga o Gmail só nos modelos do pi (Anthropic, OpenAI, OpenRouter); o Claude Code não usa as conexões. Troque o modelo e mande de novo.";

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
  if (!choice) throw new RunFailedError(NO_MODEL_CONFIGURED, false);
  const provider = providerOf(choice);
  // O Gmail so entra nos turnos do pi (`pi-turn`); o Claude Code nao monta a capability, entao `/email` nao liga nada nele.
  if (provider === "claude_code" && hasEmailCommand(ctx.turn.text)) {
    throw new RunFailedError(EMAIL_NOT_IN_CLAUDE_CODE, false);
  }
  const providerTurn = ctx.providers.require(provider);
  const history = await ctx.history();
  return providerTurn.run(ctx, { choice, prompt: withoutEmailCommand(ctx.turn.text), history });
}
