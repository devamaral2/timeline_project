export type ScopedSqlOutcome = (
  | { ok: true; columns: string[]; rows: unknown[][]; truncated: boolean }
  | { ok: false; error: string }
) & {
  /** Texto de um registro de origem `tool` entrou na resposta: quem a le marca a execucao (ADR 0082). */
  outside?: true;
};

/**
 * SELECT escrito pelo agente, executado so sobre os dados de um usuario. Quem
 * garante o escopo e a implementacao (validacao pela AST + CTEs que ja filtram
 * o usuario), nunca o texto da query. So as tarefas de pessoa e os artefatos
 * entram: os pedidos ao agente e as entradas deles ficam de fora.
 */
export interface ScopedSqlQuery {
  /** As tabelas e colunas que a query enxerga, para o prompt do agente. */
  describeSchema(): string;
  run(input: { userId: string; sql: string }): Promise<ScopedSqlOutcome>;
}
