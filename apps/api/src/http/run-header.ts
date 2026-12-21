import { RUN_HEADER } from "@repo/contracts/access-key";

/**
 * A execucao do agente que escreve, posta em toda escrita feita com o token por execucao: pelo auth, a partir do token (ADR
 * 0061), ou pelo `apps/mcp` no caminho anterior (ADR 0053). So rotula o que nasce (`created_by_run_id`); nenhum corpo a aceita.
 */
export { RUN_HEADER };

/** O id da execucao do cabecalho, ou `undefined` quando quem escreve e o dono ou a tela. */
export function runIdOf(headers: Readonly<Record<string, string | string[] | undefined>>): string | undefined {
  const value = headers[RUN_HEADER];
  return (Array.isArray(value) ? value[0] : value) || undefined;
}
