import { isSmallWindow, RunFailedError } from "@repo/agents";
import { runOriginPort } from "@repo/agents/store";
import { SqliteScopedSqlQuery } from "@repo/domain/persistence";
import type { Destination } from "../destination";
import { fastQuery } from "../fast-db/fast-query";
import { streamAtEffort } from "../model/reasoning";
import { createTurnUsageRecorder, recordAnsweredBy } from "../model/turn-log";
import { queryInstructions, queryPrompt } from "../query/query-prompt";
import { createQuerySqlCapability, lastQueryResult, queryAttempted } from "../query/query-sql";

/** O passo que a consulta mostra na caixa do pedido (o `label` e o texto predefinido do pipeline antigo). */
const QUERY_STEP = { id: "query", agent: "query", label: "Consultando dados" } as const;

/** Chamadas ao modelo no maximo: a consulta, uma ou duas correcoes e a resposta. */
const MAX_TURNS = 8;

/**
 * A consulta. Primeiro o caminho rapido (spec #432, `fastQuery`): o modelo barato preenche um comando que escolhe um SELECT
 * pronto, e a resposta sai das linhas. O que nao cabe num comando segue o agente de consulta: o modelo recebe a ferramenta
 * `query_sql` (um SELECT somente-leitura sobre a copia das linhas do usuario) e
 * responde em texto; o passo `query` fecha com `result {columns, rows, truncated}` da ultima consulta que deu certo
 * (o `RequestStepDto.result`). Nao escreve em `app.db`: a capability de dominio nem e ligada. Quando o modelo tentou
 * consultar e nada deu certo, o passo e a execucao falham com `query_rejected`. Quando ele nem tentou (a pergunta nao e
 * sobre os dados), a resposta dele vale e o passo fecha sem linhas.
 */
export const queryDestination: Destination = {
  name: "query",
  async run(ctx) {
    return (await fastQuery(ctx)) ?? modelQuery(ctx);
  },
};

async function modelQuery(ctx: Parameters<Destination["run"]>[0]) {
  const { choice } = ctx.model;
  const resolved = await ctx.model.resolve();
  // O raciocinio no esforco escolhido, como no modo modelo (entradas "Pensou" no rastro).
  const streamFn = await streamAtEffort(resolved);
  const small = isSmallWindow(resolved.model.contextWindow);
  const history = await ctx.history(resolved.model.contextWindow);
  // As linhas que a consulta devolve sao conteudo guardado no app (titulos, notas, paginas salvas): passam pela conferencia.
  const capability = ctx.guardInternet(createQuerySqlCapability({
    sql: new SqliteScopedSqlQuery(ctx.domain.database),
    userId: ctx.run.userId,
    origins: runOriginPort(ctx.store.runs, ctx.run.id, ctx.run.userId),
  }), "app");

  return ctx.updates.withStep(QUERY_STEP, async (step) => {
    const usageRecorder = choice ? createTurnUsageRecorder(ctx, choice, resolved.model) : undefined;
    if (choice) await recordAnsweredBy(ctx, choice);
    try {
      const answer = await ctx.runAgent({
        model: resolved.model,
        streamFn,
        instructions: queryInstructions(small),
        capabilities: [capability],
        active: [capability.name],
        ...queryPrompt({ text: ctx.turn.text, history, now: ctx.run.createdAt, screen: ctx.turn.context, small }),
        maxTurns: MAX_TURNS,
        ...(usageRecorder ? { onAssistantMessage: usageRecorder.onAssistantMessage } : {}),
      });
      await usageRecorder?.flush();
      // A transcricao, nao uma variavel: numa retomada a consulta ja pode ter rodado na tentativa anterior.
      const transcript = await ctx.store.log.transcript(ctx.run.id);
      const result = lastQueryResult(transcript);
      if (!result && (queryAttempted(transcript) || !answer.text.trim())) {
        await step.finish("failed", { errorCode: "query_rejected" });
        throw new RunFailedError("query_rejected: no query ran successfully", false);
      }
      await step.finish("completed", result ? { result } : {});
      return { text: answer.text };
    } catch (error) {
      // O que o modelo ja gastou conta mesmo quando a consulta falha ou e cancelada.
      await usageRecorder?.flush().catch(() => undefined);
      throw error;
    }
  });
}
