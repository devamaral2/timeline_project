import { buildUsageUpdatePayload, type Api, type AssistantMessage, type Model, type ModelChoice } from "@repo/agents";
import type { AgentRunUpdateType } from "@repo/contracts/agent-runs";
import type { TurnContext } from "../destination";
import { providerOf } from "./model-mode";

/** O que o turno le da mensagem do assistente na transcricao: os tokens e o custo da chamada. */
interface SpentMessage {
  role: string;
  timestamp?: number;
  usage?: AssistantMessage["usage"];
}

const PAGE = 500;

function hasSpent(usage: AssistantMessage["usage"] | undefined): usage is AssistantMessage["usage"] {
  return Boolean(usage && usage.input + usage.output + usage.cacheRead + usage.cacheWrite > 0);
}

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

export interface TurnUsageRecorder {
  onAssistantMessage(message: AssistantMessage, round: number): Promise<void>;
  flush(): Promise<void>;
}

/**
 * Grava `usage` em tempo real ao fim de cada rodada do PI (`onAssistantMessage`) e garante na saida (`flush`) que nenhuma
 * chamada com gasto ficou de fora, sem duplicar rodadas ja gravadas numa tentativa anterior.
 */
export function createTurnUsageRecorder(ctx: TurnContext, choice: ModelChoice, model?: Model<Api>): TurnUsageRecorder {
  let recorded: number | undefined;
  const provider = providerOf(choice);

  const writeRound = async (usage: AssistantMessage["usage"], round: number, timestamp?: number) => {
    await ctx.updates.write(
      "usage",
      buildUsageUpdatePayload({
        provider,
        modelId: choice.model,
        model,
        usage,
        round,
        at: new Date(timestamp || Date.now()),
      }),
    );
  };

  return {
    async onAssistantMessage(message, round) {
      if (!hasSpent(message.usage)) return;
      recorded ??= await countUpdates(ctx, "usage");
      if (round <= recorded) return;
      await writeRound(message.usage, round, message.timestamp);
      recorded = round;
    },
    async flush() {
      const messages = (await ctx.store.log.transcript(ctx.run.id)) as SpentMessage[];
      const spent = messages.flatMap((message) =>
        message.role === "assistant" && hasSpent(message.usage)
          ? [{ usage: message.usage, timestamp: message.timestamp }]
          : [],
      );
      const already = await countUpdates(ctx, "usage");
      recorded = already;
      for (const [index, entry] of spent.slice(already).entries()) {
        const round = already + index + 1;
        await writeRound(entry.usage, round, entry.timestamp);
        recorded = round;
      }
    },
  };
}

/**
 * `usage`: uma atualizacao por chamada ao modelo, lida da transcricao da execucao (a mensagem do assistente traz os tokens e
 * o custo dela). As chamadas que ja estao no log ficam de fora, entao repetir isto numa nova tentativa nao as conta duas
 * vezes; so as que gastaram token entram, como em `completeStructured`.
 */
export async function recordTurnUsage(ctx: TurnContext, choice: ModelChoice, model?: Model<Api>): Promise<void> {
  await createTurnUsageRecorder(ctx, choice, model).flush();
}
