/**
 * O `code` do `429` de quem ja tem execucoes abertas demais (na fila ou rodando): nada e criado, em qualquer forma de pedir
 * ao agente, e o `error` e o texto para a pessoa. Os videos esperando transcricao tem contagem propria, com o mesmo `code` e
 * texto proprio. Os numeros sao de `@repo/agents` (`MAX_OPEN_RUNS_PER_USER`, `MAX_PENDING_TRANSCRIPTIONS_PER_USER`); o que foi
 * atingido vem em `limit`.
 */
export const OPEN_RUN_LIMIT_CODE = "open_run_limit" as const;

export interface OpenRunLimitErrorBody {
  /** O texto para a pessoa. */
  error: string;
  code: typeof OPEN_RUN_LIMIT_CODE;
  limit: number;
}
