import { type DataOrigin, leastTrustedOrigin } from "@repo/contracts/data-origin";
import { sql, type SqlFragment } from "@repo/sqlite";

/**
 * A regra de `originAfter` (`provenance.ts`) como o valor de `origin` num UPDATE, calculado sobre o que esta gravado. A pessoa so devolve a linha a `person` quando foi ela a
 * escrever o conteudo (`contentRewritten`); qualquer outra escrita dela deixa a classe como esta. Um agente nunca melhora a
 * classe: fica a menos confiavel entre a gravada, a dele e a do registro que ele traz.
 */
export function updatedOrigin(author: DataOrigin, entity: { origin: DataOrigin; contentRewritten: boolean }): SqlFragment {
  if (author === "person") return entity.contentRewritten ? sql`'person'` : sql`origin`;
  return leastTrustedOrigin(author, entity.origin) === "tool" ? sql`'tool'` : sql`CASE WHEN origin = 'tool' THEN 'tool' ELSE 'model' END`;
}
