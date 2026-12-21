import { claudeCodeOwner } from "@repo/claude-code";
import { artifactModelOf } from "@repo/domain";
import { chatCapabilities } from "../capabilities";
import { gmailCapabilities, personGmailPort } from "../gmail";
import type { ProviderTurn, ProviderTurnRequest, TurnContext, TurnOutcome } from "../destination";
import { MODEL_INSTRUCTIONS, modelMessage } from "./model-prompt";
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
  const capability = ctx.domain.capability({ model: artifactModelOf(choice.provider, choice.model) });
  // No modo modelo, que e de qualquer pessoa com chave propria, a credencial do dono nao age por outra: sem a chave do
  // Composio dela, so o dono (`MCP_OWNER_USER_ID`) cai na chave do ambiente.
  const gmail = await gmailCapabilities(ctx, personGmailPort(ctx.keys, { shared: ctx.run.userId === claudeCodeOwner() }));
  // O Gmail traz conteudo de fora: passa pela conferencia de conteudo antes do modelo.
  const extras = [...chatCapabilities(ctx), ...gmail.map((capability) => ctx.guardInternet(capability, "gmail"))];
  const usageRecorder = createTurnUsageRecorder(ctx, choice, resolved.model);
  await recordAnsweredBy(ctx, choice);
  try {
    const answer = await ctx.runAgent({
      model: resolved.model,
      streamFn,
      instructions: MODEL_INSTRUCTIONS,
      capabilities: [capability, ...extras],
      active: [capability.name, ...extras.map((extra) => extra.name)],
      prompt: modelMessage({ text: prompt, history, now: new Date(), choice, screen: ctx.turn.context }),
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
