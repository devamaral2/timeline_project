import { RunFailedError, type ModelChoice } from "@repo/agents";
import { hasEmailCommand, withoutEmailCommand } from "../commands";
import type { TurnContext, TurnOutcome } from "../destination";

/** A recusa do `/email` no Claude Code: o comando so liga o Gmail nos modelos do pi. */
export const EMAIL_NOT_IN_CLAUDE_CODE =
  "O /email liga o Gmail só nos modelos do pi (Anthropic, OpenAI, OpenRouter); o Claude Code não usa as conexões. Troque o modelo e mande de novo.";

/**
 * O modo modelo com uma escolha dada: entrega o turno ao `ProviderTurn` do provedor dela (o pi para os do catalogo; o
 * `claude_code` e de outro arquivo). A conversa anterior vai como texto, a mesma para qualquer provedor. Sem escolha
 * nenhuma, o erro proprio do modelo.
 */
export async function runModelMode(ctx: TurnContext, choice: ModelChoice | undefined): Promise<TurnOutcome> {
  if (!choice) {
    await ctx.model.resolve();
    throw new RunFailedError("There is no model for this turn", false);
  }
  const provider = choice.provider;
  // O Gmail so entra nos turnos do pi (`pi-turn`); o Claude Code nao monta a capability, entao `/email` nao liga nada nele.
  if (provider === "claude_code" && hasEmailCommand(ctx.turn.text)) {
    throw new RunFailedError(EMAIL_NOT_IN_CLAUDE_CODE, false);
  }
  const providerTurn = ctx.providers.require(provider);
  const history = await ctx.history();
  return providerTurn.run(ctx, { choice, prompt: withoutEmailCommand(ctx.turn.text), history });
}
