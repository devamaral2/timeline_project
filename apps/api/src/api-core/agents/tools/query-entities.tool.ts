import { z } from "zod";
import type { ScopedSqlQuery } from "../../../domain/ports";
import type { AgentTool } from "../agent-tool";

/** Quantas linhas voltam ao agente, mesmo que a consulta devolva mais (o sandbox ja corta em 200). */
export const QUERY_ENTITIES_MAX_ROWS = 50;
/** O texto do resultado tem teto: ele volta para o modelo. */
const MAX_RESULT_CHARS = 8000;

const input = z.object({ sql: z.string().min(1).describe("Um unico SELECT de leitura.") });

/** Todo texto de celula que parece um id: so estes, e a lista curta, podem ser alvo de uma alteracao. */
function idsIn(rows: readonly unknown[][]): string[] {
  return rows.flat().flatMap((cell) => (typeof cell === "string" ? [cell.trim()] : []));
}

/**
 * `query_entities`: a leitura enxuta da agenda. Um unico `SELECT` sobre as tarefas, os artefatos, as series e os projetos
 * da propria pessoa. Quem recusa o que nao e leitura, corta as linhas e enxerga so as linhas do dono e o `ScopedSqlQuery`
 * (o escopo e do banco em que a consulta roda, nao um filtro que ela poderia contornar). Os ids do resultado passam a
 * valer como alvo de uma alteracao na mesma sessao.
 */
export function queryEntitiesTool(sql: Pick<ScopedSqlQuery, "describeSchema" | "run">): AgentTool<z.infer<typeof input>> {
  return {
    name: "query_entities",
    writes: false,
    description: [
      "Consulta de leitura sobre as tarefas, os artefatos, as séries e os projetos da própria pessoa: um único SELECT.",
      "Devolve as colunas e as linhas (poucas). Não grava nada.",
      "",
      sql.describeSchema(),
    ].join("\n"),
    input,
    async execute({ sql: text }, { owner, state }) {
      const outcome = await sql.run({ userId: owner.userId, sql: text });
      if (!outcome.ok) return { failed: true, text: `Consulta recusada: ${outcome.error}` };
      const rows = outcome.rows.slice(0, QUERY_ENTITIES_MAX_ROWS);
      const ids = idsIn(rows);
      for (const id of ids) state.knownIds.add(id);
      const truncated = outcome.truncated || outcome.rows.length > rows.length;
      const body = JSON.stringify({ columns: outcome.columns, rows, truncated });
      return { text: body.length > MAX_RESULT_CHARS ? `${body.slice(0, MAX_RESULT_CHARS)}… (cortado)` : body, ids };
    },
  };
}
