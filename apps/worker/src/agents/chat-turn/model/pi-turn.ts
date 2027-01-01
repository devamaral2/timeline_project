import { isSmallWindow } from "@repo/agents";
import { artifactModelOf } from "@repo/domain";
import { chatCapabilities } from "../capabilities";
import type { ProviderTurn, ProviderTurnRequest, TurnContext, TurnOutcome } from "../destination";
import { gmailCapabilities } from "../gmail";
import { modelInstructions, modelMessage } from "./model-prompt";
import { streamAtEffort } from "./reasoning";
import { createTurnUsageRecorder, recordAnsweredBy } from "./turn-log";

/** Idas ao modelo no maximo: cada rodada de ferramentas custa uma (o teto do modo modelo antigo). */
const MAX_TURNS = 16;

/**
 * O turno do modo modelo nos provedores do pi (ADR 0019): o prompt fixo, a capability de dominio (tarefas e artefatos, no
 * lugar do MCP da agenda), a conversa anterior como texto e a mensagem nova, no modelo e esforco que o usuario escolheu.
 * `usage` e `answered.by` ficam no log, de onde a leitura compativel tira o responsavel e o rastro; o raciocinio e as
 * ferramentas o proprio `runAgent` grava.
 */
export async function runPiTurn(ctx: TurnContext, request: ProviderTurnRequest): Promise<TurnOutcome> {
  const { choice, prompt, history } = request;
  const resolved = await ctx.model.resolve(choice);
  const streamFn = await streamAtEffort(resolved);
  // O que a capability de dominio devolve (notas, artefatos, paginas salvas) pode ter vindo de terceiros: passa pela conferencia.
  const capability = ctx.guardInternet(ctx.domain.capability({ model: artifactModelOf(choice.provider, choice.model) }), "app");
  const gmail = await gmailCapabilities(ctx);
  // O Gmail traz conteudo de fora: passa pela conferencia de conteudo antes do modelo.
  const extras = [...chatCapabilities(ctx), ...gmail.map((capability) => ctx.guardInternet(capability, "gmail"))];
  const usageRecorder = createTurnUsageRecorder(ctx, choice, resolved.model);
  await recordAnsweredBy(ctx, choice);
  try {
    const answer = await ctx.runAgent({
      model: resolved.model,
      streamFn,
      instructions: modelInstructions(isSmallWindow(resolved.model.contextWindow)),
      capabilities: [capability, ...extras],
      active: [capability.name, ...extras.map((extra) => extra.name)],
      ...modelMessage({ text: prompt, history, now: new Date(), choice, screen: ctx.turn.context }),
      maxTurns: MAX_TURNS,
      // A conversa e uma so para o cache de prompt do provedor; uma execucao solta cai no proprio id.
      sessionId: ctx.run.conversationId ?? ctx.run.id,
      onAssistantMessage: usageRecorder.onAssistantMessage,
    });
    await usageRecorder.flush();
    return { text: answer.text };
  } catch (error) {
    // O que o modelo ja gastou conta mesmo quando o turno falha ou e cancelado; a falha de gravar aqui nao esconde o erro de verdade.
    await usageRecorder.flush().catch(() => undefined);
    throw error;
  }
}

export const piProviderTurn: ProviderTurn = {
  providers: ["anthropic", "openai", "openrouter"],
  catalog: true,
  run: runPiTurn,
};
