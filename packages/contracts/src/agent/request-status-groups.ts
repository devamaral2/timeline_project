import type { RequestStatus } from "./request.dto";

/**
 * Os grupos de status de um pedido (`RequestStatus`): o unico lugar que diz o que e "aberto", "em andamento", "final" e
 * "sucesso". Quem pergunta pelo status de um pedido usa estes grupos, nunca uma lista propria.
 */

/** O pedido ainda nao terminou: a tela continua relendo. */
export const OPEN_REQUEST_STATUSES: readonly RequestStatus[] = ["queued", "running", "waiting"];

/** O pedido esta na fila ou executando, sem esperar o usuario. */
export const IN_PROGRESS_REQUEST_STATUSES: readonly RequestStatus[] = ["queued", "running"];

/** O pedido terminou, por qualquer motivo. */
export const FINAL_REQUEST_STATUSES: readonly RequestStatus[] = ["completed", "interrupted", "failed", "cancelled"];

/** O pedido terminou bem. */
export const SUCCESS_REQUEST_STATUSES: readonly RequestStatus[] = ["completed"];

export function isOpenRequestStatus(status: RequestStatus): boolean {
  return OPEN_REQUEST_STATUSES.includes(status);
}

export function isInProgressRequestStatus(status: RequestStatus): boolean {
  return IN_PROGRESS_REQUEST_STATUSES.includes(status);
}

export function isFinalRequestStatus(status: RequestStatus): boolean {
  return FINAL_REQUEST_STATUSES.includes(status);
}

export function isSuccessRequestStatus(status: RequestStatus): boolean {
  return SUCCESS_REQUEST_STATUSES.includes(status);
}

export function isInterruptedRequestStatus(status: RequestStatus): boolean {
  return status === "interrupted";
}

export function isCancelledRequestStatus(status: RequestStatus): boolean {
  return status === "cancelled";
}
