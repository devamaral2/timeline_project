import { type DataOrigin, leastTrustedOrigin } from "@repo/contracts/data-origin";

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

/**
 * O texto que o registro tem mudou de verdade? Compara o valor, e nao a presenca do campo: um formulario reenvia o que nao
 * mudou. A ordem das chaves e um campo `undefined` nao contam.
 */
export function sameContent(before: unknown, after: unknown): boolean {
  return canonical(before) === canonical(after);
}

function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) =>
    entry !== null && typeof entry === "object" && !Array.isArray(entry)
      ? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : 1)))
      : entry,
  ) ?? "";
}

/**
 * O conteudo de uma tarefa (ou do modelo de uma serie) foi escrito de novo nesta revisao: a descricao ou, sem ela, o nome.
 * Mover a data, marcar feito, trocar de projeto ou renomear quem tem descricao nao e escrever o conteudo (ADR 0082).
 */
export function rewroteText(before: { name?: unknown; description?: unknown }, after: { name?: unknown; description?: unknown }): boolean {
  return typeof after.description === "string" && after.description.trim() !== ""
    ? !sameContent(before.description, after.description)
    : !sameContent(before.name, after.name);
}

/**
 * A classe que um registro revisado passa a ter quando `author` o grava (ADR 0082). A pessoa so o devolve a `person` quando
 * foi ela a escrever o conteudo; um agente nunca melhora a classe e nunca deixa um registro como `person`.
 */
export function originAfter(author: DataOrigin, entity: { origin: DataOrigin; contentRewritten: boolean }): DataOrigin {
  if (author === "person") return entity.contentRewritten ? "person" : entity.origin;
  return leastTrustedOrigin("model", author, entity.origin);
}
