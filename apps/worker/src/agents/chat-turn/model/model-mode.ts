import { RunFailedError, type ModelChoice } from "@repo/agents";
import { hasEmailCommand, withoutEmailCommand } from "../commands";
import type { TurnContext, TurnOutcome } from "../destination";
import { usesGmail } from "../gmail";

/** A recusa do `/email` no Claude Code: o comando so liga o Gmail nos modelos do pi. */
export const EMAIL_NOT_IN_CLAUDE_CODE =
  "O /email liga o Gmail só nos modelos do pi (Anthropic, OpenAI, OpenRouter); o Claude Code não usa as conexões. Troque o modelo e mande de novo.";

/** A recusa do Claude Code numa conversa com o Gmail: ele abre a web por conta propria, e o que foi lido esta na conversa. */
export const GMAIL_NOT_IN_CLAUDE_CODE =
  "Esta conversa usa o Gmail e não abre páginas, e o Claude Code abre: ele não roda aqui. Abra uma conversa nova para usar o Claude Code, ou troque o modelo para continuar nesta.";

/**
 * O modo modelo com uma escolha dada: entrega o turno ao `ProviderTurn` do provedor dela (o pi para os do catalogo; o
 * `claude_code` e de outro arquivo). A conversa anterior vai como texto, a mesma para qualquer provedor. Sem escolha
 * nenhuma, o erro proprio do modelo. A conversa com o Gmail nao vai ao `claude_code`.
 */
export async function runModelMode(ctx: TurnContext, choice: ModelChoice | undefined): Promise<TurnOutcome> {
  // O Gmail so entra nos turnos do pi (`pi-turn`); o Claude Code nao monta a capability, entao `/email` nao liga nada nele.
  if (choice?.provider === "claude_code" && hasEmailCommand(ctx.turn.text)) {
    throw new RunFailedError(EMAIL_NOT_IN_CLAUDE_CODE, false);
  }
  // Depois da recusa acima, para ela nao marcar a conversa; antes de o agente rodar, para o `/email` valer mesmo se o turno cair.
  const gmail = await usesGmail(ctx);
  if (!choice) {
    await ctx.model.resolve();
    throw new RunFailedError("There is no model for this turn", false);
  }
  const provider = choice.provider;
  if (gmail && provider === "claude_code") throw new RunFailedError(GMAIL_NOT_IN_CLAUDE_CODE, false);
  const providerTurn = ctx.providers.require(provider);
  // O `claude_code` nao e do pi, e a janela dele e grande.
  const history = await ctx.history(provider === "claude_code" ? undefined : (await ctx.model.resolve(choice)).model.contextWindow);
  return providerTurn.run(ctx, { choice, prompt: withoutEmailCommand(ctx.turn.text), history });
}
