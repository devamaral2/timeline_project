import type { RequestDto } from "@repo/contracts";

/** Do mais novo (criado) para o mais antigo; o id desempata (os ids crescem com a criacao). */
export function newestFirst(a: Pick<RequestDto, "createdAt" | "id">, b: Pick<RequestDto, "createdAt" | "id">): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}
