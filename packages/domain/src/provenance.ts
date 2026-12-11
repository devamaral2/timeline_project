/** O teto, em caracteres, do id da execucao e da chave de idempotencia (o CHECK das colunas diz o mesmo). */
export const MAX_PROVENANCE_TEXT_LENGTH = 200;

/**
 * Confere o id da execucao de agente (`created_by_run_id`) e a chave de idempotencia: texto de verdade, sem ser so
 * espaco e sem passar do teto. Ausente vale: uma tarefa de pessoa nao tem nenhum dos dois.
 */
export function assertProvenanceText(label: string, value: string | undefined, fail: (message: string) => Error): void {
  if (value === undefined) return;
  if (value.trim() === "") throw fail(`${label} cannot be empty`);
  if (value.length > MAX_PROVENANCE_TEXT_LENGTH) {
    throw fail(`${label} is longer than ${MAX_PROVENANCE_TEXT_LENGTH} characters`);
  }
}
