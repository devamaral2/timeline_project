import { RunFailedError } from "@repo/agents";
import type { Destination } from "../destination";
import { recordedDecision } from "../route";

/**
 * O Roteador ficou em duvida (spec #509): o turno acaba na pergunta dele. Ela ja esta na decisao gravada, entao a nova
 * tentativa nao chama modelo nenhum; a execucao fica Aguardando resposta como a de um agente que perguntou (ADR 0046).
 */
export const askDestination: Destination = {
  name: "ask",
  async run(ctx) {
    const question = (await recordedDecision(ctx))?.question;
    if (!question) throw new RunFailedError("The turn that asks has no question", false);
    await ctx.ask(question);
    return { text: question.text };
  },
};
