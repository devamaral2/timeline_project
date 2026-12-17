/**
 * A execucao do agente que escreve, posta pelo `apps/mcp` em toda escrita feita com o token por execucao (ADR 0053). So rotula o que
 * nasce (`created_by_run_id`); nenhum corpo a aceita.
 */
export const RUN_HEADER = "x-braid-run-id";

/** O id da execucao do cabecalho, ou `undefined` quando quem escreve e o dono ou a tela. */
export function runIdOf(headers: Readonly<Record<string, string | string[] | undefined>>): string | undefined {
  const value = headers[RUN_HEADER];
  return (Array.isArray(value) ? value[0] : value) || undefined;
}
