import type { TaskPriority } from "@repo/contracts";

/** Ordem fixa dos níveis de prioridade: é a ordem das fichas na gaveta de filtros (`task-facets.ts`). */
export const PRIORITY_ORDER: readonly TaskPriority[] = ["urgent", "high", "medium", "low"];
