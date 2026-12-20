import { RunFailedError } from "@repo/agents";
import { SqliteScopedSqlQuery } from "@repo/domain/persistence";
import type { BonsaiCompletion } from "@repo/routing";
import { bonsaiConfigured, createBonsaiCompletion } from "../bonsai/bonsai-client";
import { fastQuery } from "../bonsai/fast-query";
import type { Destination } from "../destination";
import { streamAtEffort } from "../model/reasoning";
import { queryInstructions, queryPrompt } from "../query/query-prompt";
import { createQuerySqlCapability, lastQueryResult } from "../query/query-sql";

/** O passo que a consulta mostra na caixa do pedido (o `label` e o texto predefinido do pipeline antigo). */
const QUERY_STEP = { id: "query", agent: "query", label: "Consultando dados" } as const;

/** Chamadas ao modelo no maximo: a consulta, uma ou duas correcoes e a resposta. */
const MAX_TURNS = 8;

/**
 * A consulta. Primeiro o caminho rapido do Bonsai (ADR 0056, `fastQuery`): um comando curto escolhe um SELECT pronto e a
 * resposta sai das linhas, sem modelo. O que nao cabe num comando segue o agente de consulta: o modelo recebe a ferramenta
 * `query_sql` (um SELECT somente-leitura sobre a copia das linhas do usuario) e
 * responde em texto; o passo `query` fecha com `result {columns, rows, truncated}` da ultima consulta que deu certo
 * (o `RequestStepDto.result`). Nao escreve em `app.db`: a capability de dominio nem e ligada. Sem consulta que tenha dado
 * certo, o passo e a execucao falham com `query_rejected`, como o passo do pipeline antigo.
 */
export function createQueryDestination(options: { bonsai?: BonsaiCompletion } = {}): Destination {
  const configured = createBonsaiCompletion();
  // Sem `BONSAI_URL` neste ambiente o caminho rapido nem comeca (nao le contexto nem chama a rede).
  const pick = () => options.bonsai ?? (bonsaiConfigured() ? configured : undefined);
  return {
    name: "query",
    async run(ctx) {
      const bonsai = pick();
      const fast = bonsai ? await fastQuery(ctx, bonsai) : undefined;
      if (fast) return fast;
      return modelQuery(ctx);
    },
  };
}

async function modelQuery(ctx: Parameters<Destination["run"]>[0]) {
    const resolved = await ctx.model.resolve();
    // O raciocinio no esforco escolhido, como no modo modelo (entradas "Pensou" no rastro).
    const streamFn = await streamAtEffort(resolved);
    const history = await ctx.history();
    const capability = createQuerySqlCapability({ sql: new SqliteScopedSqlQuery(ctx.domain.database), userId: ctx.run.userId });

    return ctx.updates.withStep(QUERY_STEP, async (step) => {
      const answer = await ctx.runAgent({
        model: resolved.model,
        streamFn,
        instructions: queryInstructions(ctx.run.createdAt),
        capabilities: [capability],
        active: [capability.name],
        prompt: queryPrompt({ text: ctx.turn.text, history, screen: ctx.turn.context }),
        maxTurns: MAX_TURNS,
      });
      // A transcricao, nao uma variavel: numa retomada a consulta ja pode ter rodado na tentativa anterior.
      const result = lastQueryResult(await ctx.store.log.transcript(ctx.run.id));
      if (!result) {
        await step.finish("failed", { errorCode: "query_rejected" });
        throw new RunFailedError("query_rejected: no query ran successfully", false);
      }
      await step.finish("completed", { result });
      return { text: answer.text };
    });
}

export const queryDestination: Destination = createQueryDestination();
