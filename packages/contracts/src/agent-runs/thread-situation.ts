import type { ThreadSituation } from "./thread.dto";

/** As situacoes da thread, na ordem em que a tela as mostra. */
export const THREAD_SITUATIONS = ["awaiting_review", "reserved", "routines", "finished"] as const satisfies readonly ThreadSituation[];

/** As que a pessoa escolhe: `routines` e do servidor (a tarefa agendada). */
export const CHOOSABLE_THREAD_SITUATIONS = ["awaiting_review", "reserved", "finished"] as const satisfies readonly ThreadSituation[];
