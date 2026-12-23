import { type AgentsStore, APP_OWN_TOOLS } from "@repo/agents/store";

/** Quanto tempo depois de a execucao terminar o que veio de fora fica no registro (spec #534). */
export const OUTSIDE_CONTENT_RETENTION_MS = 30 * 24 * 60 * 60_000;
/** Quantas execucoes uma varredura trata: o atraso se paga aos poucos, sem prender o banco. */
export const OUTSIDE_CONTENT_BATCH = 50;
/** O que fica no lugar do conteudo. */
export const OUTSIDE_CONTENT_REMOVED_MARK = "[conteúdo removido pelo prazo de 30 dias]";

/** Um lote da retencao: devolve quantas execucoes passaram por ela. */
export async function removeOutsideContent(store: AgentsStore, now: Date): Promise<number> {
  const { runs } = await store.log.removeOutsideContent({
    finishedBefore: new Date(now.getTime() - OUTSIDE_CONTENT_RETENTION_MS),
    fromOutside: (toolName) => !APP_OWN_TOOLS.has(toolName),
    mark: OUTSIDE_CONTENT_REMOVED_MARK,
    limit: OUTSIDE_CONTENT_BATCH,
  });
  return runs;
}
