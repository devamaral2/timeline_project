import { artifactModelOf } from "@repo/domain";
import { isCatalogProvider, type ModelChoice, RunFailedError } from "@repo/agents";
import type { BonsaiCompletion } from "@repo/routing";
import { bonsaiConfigured, createBonsaiCompletion } from "../bonsai/bonsai-client";
import { fastWrite } from "../bonsai/fast-write";
import { chatCapabilities } from "../capabilities";
import { promptOf } from "../commands";
import type { Destination, TurnContext } from "../destination";
import { streamAtEffort } from "../model/reasoning";
import { createTurnUsageRecorder, recordAnsweredBy } from "../model/turn-log";
import { APPLY_CHANGES_TOOL, appliedCalls, createWriteCapability, WRITE_CAPABILITY } from "../write/write-capability";
import { loadWriteContext } from "../write/write-context";
import { writeInstructions, writePrompt } from "../write/write-prompt";

/** O passo que a escrita mostra na caixa do pedido (o `label` e o texto predefinido do pipeline antigo, o agente `entity`). */
const WRITE_STEP = { id: "entity", agent: "entity", label: "Criando e atualizando registros" } as const;

/** Chamadas ao modelo no maximo: uma busca ou duas, a escrita, uma correcao e a resposta. */
const MAX_TURNS = 8;

/** O modelo que escreve: a escolha do usuario no turno ou o padrao do ambiente. O `claude_code` e do modo modelo, nao do pi. */
function writeChoice(ctx: TurnContext): ModelChoice | undefined {
  const { requested, fallback } = ctx.model;
  return requested && requested.provider !== "claude_code" ? requested : fallback;
}

async function run(ctx: TurnContext) {
  const choice = writeChoice(ctx);
  const resolved = await ctx.model.resolve(choice);
  // O raciocinio no esforco escolhido, como no modo modelo (entradas "Pensou" no rastro).
  const streamFn = await streamAtEffort(resolved);
  // O "agora" e o da criacao da execucao: uma nova tentativa ve o mesmo contexto e as mesmas datas relativas.
  const now = ctx.run.createdAt;
  const context = await loadWriteContext({ database: ctx.domain.database, userId: ctx.run.userId, now });
  const history = await ctx.history();
  // Marca os artefatos com o modelo que de fato escreve (nao com a escolha crua do turno, que pode ser `claude_code`).
  const writer = choice ? artifactModelOf(choice.provider, choice.model) : undefined;
  const already = appliedCalls(await ctx.store.log.transcript(ctx.run.id));
  const capability = createWriteCapability(ctx.domain.capability({ model: writer }), already);
  const extras = chatCapabilities(ctx, { scheduling: false });

  return ctx.updates.withStep(WRITE_STEP, async (step) => {
    const catalogChoice = choice && isCatalogProvider(choice.provider) ? choice : undefined;
    const usageRecorder = catalogChoice ? createTurnUsageRecorder(ctx, catalogChoice, resolved.model) : undefined;
    if (catalogChoice) await recordAnsweredBy(ctx, catalogChoice);

    try {
      const answer = await ctx.runAgent({
        model: resolved.model,
        streamFn,
        instructions: writeInstructions(now),
        capabilities: [capability, ...extras],
        active: [WRITE_CAPABILITY, ...extras.map((extra) => extra.name)],
        prompt: writePrompt({ text: promptOf(ctx.turn.text), history, screen: ctx.turn.context, context }),
        maxTurns: MAX_TURNS,
        sessionId: ctx.run.conversationId ?? ctx.run.id,
        ...(usageRecorder ? { onAssistantMessage: usageRecorder.onAssistantMessage } : {}),
      });
      await usageRecorder?.flush();
      // A transcricao, nao uma variavel: numa retomada a escrita ja pode ter rodado na tentativa anterior.
      if (appliedCalls(await ctx.store.log.transcript(ctx.run.id)).length === 0) {
        await step.finish("failed", { errorCode: "empty" });
        throw new RunFailedError(`empty: the model saved nothing (no ${APPLY_CHANGES_TOOL} call succeeded)`, false);
      }
      return { text: answer.text };
    } catch (error) {
      await usageRecorder?.flush().catch(() => undefined);
      throw error;
    }
  });
}

/**
 * A escrita de entidades. Primeiro o caminho rapido do Bonsai (ADR 0056, `fastWrite`): um comando curto vira UMA chamada de
 * `apply_changes`, no passo `entity`, e a resposta e uma frase pronta. O que nao cabe num comando segue o agente de escrita:
 * o modelo recebe o pedido e a lista curta do que ja existe (o contexto do `entity` do pipeline
 * antigo, mais as series com o id) e grava tudo numa chamada de `apply_changes` da capability de dominio, que cria e
 * altera em lote (tudo ou nada), marca cada linha com a execucao e a chave de idempotencia e registra o `entity.touched`.
 * O passo `entity` fecha concluido se o lote entrou; sem lote gravado ele e a execucao falham com `empty`, como o passo
 * do pipeline antigo. A resposta do modelo e o texto do turno.
 */
export function createWriteDestination(options: { bonsai?: BonsaiCompletion } = {}): Destination {
  const configured = createBonsaiCompletion();
  // Sem `BONSAI_URL` neste ambiente o caminho rapido nem comeca (nao le contexto nem chama a rede).
  const pick = () => options.bonsai ?? (bonsaiConfigured() ? configured : undefined);
  return {
    name: "write",
    async run(ctx) {
      // Ja gravado pelo agente de escrita numa tentativa anterior: segue com ele, para nao gravar duas vezes.
      const bonsai = pick();
      if (bonsai && appliedCalls(await ctx.store.log.transcript(ctx.run.id)).length === 0) {
        const fast = await fastWrite(ctx, bonsai, WRITE_STEP);
        if (fast) return fast;
      }
      return run(ctx);
    },
  };
}

export const writeDestination: Destination = createWriteDestination();
