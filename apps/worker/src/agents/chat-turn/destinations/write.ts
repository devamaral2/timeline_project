import { RunFailedError } from "@repo/agents";
import { artifactModelOf } from "@repo/domain";
import { chatCapabilities } from "../capabilities";
import { promptOf } from "../commands";
import type { Destination, TurnContext } from "../destination";
import { fastWrite } from "../fast-db/fast-write";
import { streamAtEffort } from "../model/reasoning";
import { createTurnUsageRecorder, recordAnsweredBy } from "../model/turn-log";
import { APPLY_CHANGES_TOOL, appliedCalls, createWriteCapability, WRITE_CAPABILITY } from "../write/write-capability";
import { loadWriteContext, type WriteContext } from "../write/write-context";
import { writeInstructions, writePrompt } from "../write/write-prompt";

/** O passo que a escrita mostra na caixa do pedido (o `label` e o texto predefinido do pipeline antigo, o agente `entity`). */
const WRITE_STEP = { id: "entity", agent: "entity", label: "Criando e atualizando registros" } as const;

/** Chamadas ao modelo no maximo: uma busca ou duas, a escrita, uma correcao e a resposta. */
const MAX_TURNS = 8;

async function run(ctx: TurnContext) {
  const { choice } = ctx.model;
  const resolved = await ctx.model.resolve();
  // O raciocinio no esforco escolhido, como no modo modelo (entradas "Pensou" no rastro).
  const streamFn = await streamAtEffort(resolved);
  // O "agora" e o da criacao da execucao: uma nova tentativa ve o mesmo contexto e as mesmas datas relativas.
  const now = ctx.run.createdAt;
  const loaded = await loadWriteContext({ database: ctx.domain.database, userId: ctx.run.userId, now });
  // Os nomes, projetos e o comeco dos textos que ja existem vao no prompt e sao conteudo guardado no app (uma pagina salva pela
  // extensao pode trazer ordens no titulo): passam pela conferencia. Sem resposta, o agente escreve sem a lista e acha o resto
  // pelas ferramentas, que tambem passam por ela.
  const isEmpty = loaded.projects.length + loaded.tasks.length + loaded.artifacts.length + loaded.series.length === 0;
  const withheld = isEmpty ? undefined : await ctx.screenContent(JSON.stringify(loaded), { source: "app", tool: "write-context" });
  const context: WriteContext = withheld === undefined ? loaded : { projects: [], tasks: [], artifacts: [], series: [], fromOutside: false };
  // A lista vai no prompt: um registro `tool` nela marca a execucao antes de o modelo a ler (ADR 0082).
  if (context.fromOutside) await ctx.store.runs.markOutsideRead(ctx.run.id);
  const history = await ctx.history();
  // Marca os artefatos com o modelo que de fato escreve (nao com a escolha crua da conversa, que pode ser `claude_code`).
  const writer = choice ? artifactModelOf(choice.provider, choice.model) : undefined;
  const already = appliedCalls(await ctx.store.log.transcript(ctx.run.id));
  // O que as ferramentas de leitura devolvem (a lista do que existe) e conteudo guardado no app: passa pela conferencia. O resultado
  // de `apply_changes` fica de fora: e o eco do que o proprio agente acabou de gravar, e um resultado retido contaria como "nada
  // gravado" (`appliedCalls` le a transcricao) numa gravacao que de fato aconteceu.
  const writing = createWriteCapability(ctx.domain.capability({ model: writer }), already);
  const reading = ctx.guardInternet({ ...writing, tools: (writing.tools ?? []).filter((tool) => tool.name !== APPLY_CHANGES_TOOL) }, "app");
  const capability = { ...writing, tools: [...(writing.tools ?? []).filter((tool) => tool.name === APPLY_CHANGES_TOOL), ...(reading.tools ?? [])] };
  const extras = chatCapabilities(ctx, { scheduling: false });

  return ctx.updates.withStep(WRITE_STEP, async (step) => {
    const usageRecorder = choice ? createTurnUsageRecorder(ctx, choice, resolved.model) : undefined;
    if (choice) await recordAnsweredBy(ctx, choice);

    try {
      const answer = await ctx.runAgent({
        model: resolved.model,
        streamFn,
        instructions: writeInstructions(),
        capabilities: [capability, ...extras],
        active: [WRITE_CAPABILITY, ...extras.map((extra) => extra.name)],
        ...writePrompt({ text: promptOf(ctx.turn.text), history, now, screen: ctx.turn.context, context }),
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
 * A escrita de entidades. Primeiro o caminho rapido (spec #432, `fastWrite`): o comando que o modelo barato preenche vira UMA
 * chamada de `apply_changes`, no passo `entity`, e a resposta e uma frase pronta. O que nao cabe num comando segue o agente de
 * escrita: o modelo recebe o pedido e a lista curta do que ja existe (o contexto do `entity` do pipeline
 * antigo, mais as series com o id) e grava tudo numa chamada de `apply_changes` da capability de dominio, que cria e
 * altera em lote (tudo ou nada), marca cada linha com a execucao e a chave de idempotencia e registra o `entity.touched`.
 * O passo `entity` fecha concluido se o lote entrou; sem lote gravado ele e a execucao falham com `empty`, como o passo
 * do pipeline antigo. A resposta do modelo e o texto do turno.
 */
export const writeDestination: Destination = {
  name: "write",
  async run(ctx) {
    // Ja gravado pelo agente de escrita numa tentativa anterior: segue com ele, para nao gravar duas vezes.
    if (appliedCalls(await ctx.store.log.transcript(ctx.run.id)).length === 0) {
      const fast = await fastWrite(ctx, WRITE_STEP);
      if (fast) return fast;
    }
    return run(ctx);
  },
};
