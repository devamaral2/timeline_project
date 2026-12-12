import type { ModelChoice } from "@repo/agents";
import type { AgentRunUpdateType } from "@repo/contracts/agent-runs";
import type { TurnContext } from "../destination";
import { providerOf } from "./model-mode";

/** O que o turno le da mensagem do assistente na transcricao: os tokens e o custo da chamada. */
interface SpentMessage {
  role: string;
  usage?: { input: number; output: number; cacheRead: number; cacheWrite: number; cost: { total: number } };
}

const PAGE = 500;

/** Quantas atualizacoes de um tipo a execucao ja tem no log: uma nova tentativa nao grava de novo o que ficou. */
export async function countUpdates(ctx: TurnContext, type: AgentRunUpdateType): Promise<number> {
  let count = 0;
  for (let afterSeq = 0; ; ) {
    const page = await ctx.store.log.read(ctx.run.id, { afterSeq, limit: PAGE });
    for (const entry of page) if (entry.type === type) count += 1;
    if (page.length < PAGE) return count;
    afterSeq = page[page.length - 1]?.seq ?? afterSeq;
  }
}

/** `answered.by`: quem responde, uma vez por execucao (o `provider` e o da escolha do usuario, nao o id interno do modelo do pi). */
export async function recordAnsweredBy(ctx: TurnContext, choice: ModelChoice): Promise<void> {
  if ((await countUpdates(ctx, "answered.by")) > 0) return;
  await ctx.updates.write("answered.by", { provider: providerOf(choice), model: choice.model, effort: choice.effort });
}

/**
 * `usage`: uma atualizacao por chamada ao modelo, lida da transcricao da execucao (a mensagem do assistente traz os tokens e
 * o custo dela). As chamadas que ja estao no log ficam de fora, entao repetir isto numa nova tentativa nao as conta duas
 * vezes; so as que gastaram token entram, como em `completeStructured`.
 */
export async function recordTurnUsage(ctx: TurnContext, choice: ModelChoice): Promise<void> {
  const messages = (await ctx.store.events.transcript(ctx.run.id)) as SpentMessage[];
  const spent = messages.flatMap((message) => {
    const usage = message.role === "assistant" ? message.usage : undefined;
    return usage && usage.input + usage.output + usage.cacheRead + usage.cacheWrite > 0 ? [usage] : [];
  });
  const recorded = await countUpdates(ctx, "usage");
  for (const { input, output, cacheRead, cacheWrite, cost } of spent.slice(recorded)) {
    await ctx.updates.write("usage", {
      provider: providerOf(choice),
      model: choice.model,
      inputTokens: input + cacheRead + cacheWrite,
      outputTokens: output,
      costUsd: cost.total,
    });
  }
}
