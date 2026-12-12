import type { RequestDto } from "@repo/contracts";
import { newestFirst } from "./ordering";
import type { RequestLookup, RequestReadModel } from "./request-read-model";

/**
 * A porta do armazenamento antigo (`RequestStore` + `request-view.ts`), que a rota de leitura consulta quando o id nao e do
 * `agents.db` (D6 do plano da #352). Esta pasta nao a liga a nada: quem registra a rota (S22a) a implementa sobre o que ja
 * existe e a deixa de implementar na contracao (S33), quando o armazenamento antigo sai.
 */
export interface LegacyRequestReader {
  /** `undefined`: o pedido nao existe no armazenamento antigo (ou e de outro usuario). */
  get(userId: string, id: string): Promise<RequestDto | undefined>;
  list(userId: string, limit: number): Promise<RequestDto[]>;
}

/**
 * Um pedido pelo id, na ordem da leitura dupla: o `agents.db` primeiro e, so se o id nao esta la, o armazenamento antigo.
 * `undefined`: nenhum dos dois o conhece (a rota responde 404). Um id que o `agents.db` conhece e responde e dele, sem olhar
 * o antigo; um que ele conhece mas nao e pedido (`not_a_request`) tambem cai no antigo, que pode te-lo com esse id.
 */
export async function getRequestDualRead(
  readModel: Pick<RequestReadModel, "get">,
  legacy: Pick<LegacyRequestReader, "get">,
  userId: string,
  id: string,
): Promise<RequestDto | undefined> {
  const lookup: RequestLookup = await readModel.get(userId, id);
  if (lookup.found) return lookup.request;
  return legacy.get(userId, id);
}

/** A lista das duas fontes juntas: do mais novo para o mais antigo, cortada em `limit`. */
export async function listRequestsDualRead(
  readModel: Pick<RequestReadModel, "list">,
  legacy: Pick<LegacyRequestReader, "list">,
  userId: string,
  limit: number,
): Promise<RequestDto[]> {
  const [current, old] = await Promise.all([readModel.list(userId, { limit }), legacy.list(userId, limit)]);
  return mergeNewestFirst(current, old).slice(0, limit);
}

/** Intercala duas listas, do mais novo para o mais antigo. */
export function mergeNewestFirst(a: readonly RequestDto[], b: readonly RequestDto[]): RequestDto[] {
  return [...a, ...b].sort(newestFirst);
}
