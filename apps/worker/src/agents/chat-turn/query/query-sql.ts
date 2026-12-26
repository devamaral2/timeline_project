import type { AgentCapability, AnyAgentTool } from "@repo/agents";
import type { RunOriginPort } from "@repo/agents/store";
import type { ScopedSqlQuery } from "@repo/domain";

/** Quantas linhas o passo de consulta guarda (e o modelo ve): o teto da caixa do pedido, o mesmo do pipeline antigo. */
export const QUERY_RESULT_ROWS = 50;

export const QUERY_SQL_TOOL = "query_sql";
export const QUERY_SQL_CAPABILITY = "query-sql";

/** O resultado de uma consulta, na forma de `RequestStepDto.result`. */
export interface QueryResult {
  columns: string[];
  rows: unknown[][];
  truncated: boolean;
}

export interface QuerySqlOptions {
  /** O executor somente-leitura sobre a copia das linhas do usuario (`SqliteScopedSqlQuery`). */
  sql: ScopedSqlQuery;
  /** O usuario da execucao: nunca e argumento da ferramenta, o modelo nao escolhe de quem sao as linhas. */
  userId: string;
  /** Marca a execucao quando a resposta traz texto de um registro de origem `tool` (ADR 0082). */
  origins: Pick<RunOriginPort, "markOutsideRead">;
}

const INSTRUCTION = [
  `Tool ${QUERY_SQL_TOOL}: runs ONE read-only SELECT over the user's own tasks and artifacts and returns its columns and rows (at most ${QUERY_RESULT_ROWS}).`,
  "A rejected query comes back as an error with the reason: fix it and call the tool again.",
  "Only these tables and columns exist:",
].join("\n");

/**
 * A capability de consulta: uma ferramenta, `query_sql`, que executa um SELECT pelo executor com escopo do usuario (as
 * linhas de outro usuario nao existem no banco em que o SQL roda) e devolve colunas e linhas. Nao escreve em lugar
 * nenhum: o executor e somente-leitura e a capability nao recebe repositorio algum. As linhas ficam no `details` do
 * resultado, que a transcricao guarda; e dali que o passo as le (`lastQueryResult`).
 */
export function createQuerySqlCapability(options: QuerySqlOptions): AgentCapability {
  const querySql: AnyAgentTool = {
    name: QUERY_SQL_TOOL,
    label: "Query the user's records",
    description: `Runs one read-only SELECT (CTEs allowed) over the user's tasks and artifacts. Returns the columns and at most ${QUERY_RESULT_ROWS} rows.`,
    parameters: {
      type: "object",
      properties: { sql: { type: "string", description: "A single SELECT statement." } },
      required: ["sql"],
      additionalProperties: false,
    },
    execute: async (_toolCallId, params: { sql?: unknown }) => {
      const text = typeof params?.sql === "string" ? params.sql.trim() : "";
      if (text === "") throw new Error(`${QUERY_SQL_TOOL}: "sql" must be a non-empty SELECT statement`);
      const outcome = await options.sql.run({ userId: options.userId, sql: text });
      if (outcome.outside) await options.origins.markOutsideRead();
      if (!outcome.ok) throw new Error(outcome.error);
      const result: QueryResult = {
        columns: outcome.columns,
        rows: outcome.rows.slice(0, QUERY_RESULT_ROWS),
        truncated: outcome.truncated || outcome.rows.length > QUERY_RESULT_ROWS,
      };
      // O modelo ve a origem mesmo sem ter pedido a coluna; a caixa do pedido (`details`) continua a mesma.
      const read = outcome.outside ? { ...result, origin: "tool" } : result;
      return { content: [{ type: "text" as const, text: JSON.stringify(read) }], details: result };
    },
  };
  return {
    name: QUERY_SQL_CAPABILITY,
    tools: [querySql],
    instruction: `${INSTRUCTION}\n\n${options.sql.describeSchema()}`,
  };
}

function isQueryResult(value: unknown): value is QueryResult {
  const candidate = value as Partial<QueryResult> | null | undefined;
  return Array.isArray(candidate?.columns) && Array.isArray(candidate?.rows) && typeof candidate?.truncated === "boolean";
}

/** O modelo chegou a chamar `query_sql`, com ou sem sucesso. */
export function queryAttempted(messages: readonly unknown[]): boolean {
  return messages.some((entry) => {
    const message = entry as { role?: string; toolName?: string };
    return message?.role === "toolResult" && message.toolName === QUERY_SQL_TOOL;
  });
}

/**
 * O resultado da ultima consulta que deu certo na conversa do agente. Le a transcricao (nao uma variavel da ferramenta)
 * porque numa retomada a tentativa anterior ja pode ter rodado a consulta: a ferramenta nao roda de novo, mas o resultado
 * dela esta gravado.
 */
export function lastQueryResult(messages: readonly unknown[]): QueryResult | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index] as { role?: string; toolName?: string; isError?: boolean; details?: unknown };
    if (message?.role === "toolResult" && message.toolName === QUERY_SQL_TOOL && !message.isError && isQueryResult(message.details)) {
      return message.details;
    }
  }
  return undefined;
}
