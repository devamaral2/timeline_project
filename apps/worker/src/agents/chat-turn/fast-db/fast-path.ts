import { isMachineProvider } from "@repo/agents";
import type { TurnContext } from "../destination";
import { answersRouterQuestion } from "../route";

/**
 * Quando o modelo barato nao pode atalhar o agente. A resposta a uma pergunta do Roteador: o texto sozinho nao diz o pedido. E o
 * turno de um modelo do computador da pessoa (ADR 0107): quem o escolheu quer a resposta dele, e com o computador desligado o
 * atalho responderia da nuvem em nome dele.
 */
export async function leavesToAgent(ctx: TurnContext): Promise<boolean> {
  const provider = ctx.model.choice?.provider;
  return (provider !== undefined && isMachineProvider(provider)) || answersRouterQuestion(ctx);
}
