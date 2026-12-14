import type { TaskStatus } from "./task-types";

/*
 * Perguntas sobre o status de uma tarefa de pessoa que web, Android e desktop repetem. Os status de pedido (agente) tem os
 * grupos deles em `agent/request-status-groups.ts`.
 */

/** O lembrete da tarefa se cala: feita, cancelada ou reservada (a reservada nao tem data). */
export function endsReminders(status: TaskStatus | undefined): boolean {
  return status === "done" || status === "cancel" || status === "reserved";
}

/** A subtarefa esta fechada: o nome sai riscado no tom apagado. */
export function isClosedStatus(status: TaskStatus | undefined): boolean {
  return status === "done" || status === "cancel";
}

/** A subtarefa entra na conta de feitas da fracao ("1/4"). */
export function countsAsDone(status: TaskStatus | undefined): boolean {
  return status === "done";
}
