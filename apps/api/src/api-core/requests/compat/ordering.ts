import type { RequestDto } from "@repo/contracts";

/** Do de atividade mais recente para o mais antigo; o id desempata (os ids crescem com a criacao). */
export function mostActive(a: { updatedAt: Date; id: string }, b: { updatedAt: Date; id: string }): number {
  const delta = b.updatedAt.getTime() - a.updatedAt.getTime();
  if (delta !== 0) return delta;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

/** O mesmo, sobre o que o cliente recebe (`updatedAt` e o da ultima atividade do pedido). */
export function mostRecentlyActive(a: Pick<RequestDto, "updatedAt" | "id">, b: Pick<RequestDto, "updatedAt" | "id">): number {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt < b.updatedAt ? 1 : -1;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}
