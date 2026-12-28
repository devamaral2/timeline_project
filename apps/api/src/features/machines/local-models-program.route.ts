import type { LocalChatReportResult, MachineOrderAcceptance, MachineReportResult } from "@repo/contracts";
import { MACHINE_REPORT_BODY_LIMIT_BYTES } from "@repo/contracts";
import { LOCAL_CHAT_REPORT_BODY_LIMIT_BYTES } from "@repo/contracts/device-key";
import { LOCAL_CHAT_LIMITS } from "@repo/contracts/schemas";
import type { ApiRoute, ApiRouteOperation, ApiStreamRoute } from "../../http/api-route";
import type { MachineTurnsUseCase } from "./machine-turns.usecase";
import type { MachinesUseCase } from "./machines.usecase";

/**
 * As rotas do programa que roda modelos no computador da pessoa sem o app Candeia (ADR 0100). Ele entra com a chave presa a um computador:
 * o auth so assina o cracha para os caminhos desse computador, e o cracha vale so para o caminho assinado. As regras sao as mesmas das
 * rotas do app; o que muda e que ele so relata turnos que a pessoa pediu daqui.
 */
const program = { authentication: "local-models-device-key" } as const;

export const programReportOperation = {
  method: "PUT", path: "/api/local-models/:machineId", status: 200, bodyLimit: MACHINE_REPORT_BODY_LIMIT_BYTES, ...program,
} as const satisfies ApiRouteOperation;
export const programOrdersOperation = { method: "GET", path: "/api/local-models/:machineId/orders", status: 200, longPoll: true, ...program } as const satisfies ApiRouteOperation;
export const programAcceptOperation = { method: "POST", path: "/api/local-models/:machineId/orders/:orderId/accept", status: 200, ...program } as const satisfies ApiRouteOperation;
export const programTurnOperation = {
  method: "PUT", path: "/api/local-models/:machineId/sessions/:sessionId", status: 200,
  inputLimits: { text: { answer: LOCAL_CHAT_LIMITS.answerChars } }, bodyLimit: LOCAL_CHAT_REPORT_BODY_LIMIT_BYTES, ...program,
} as const satisfies ApiRouteOperation;

/** `PUT /api/local-models/:machineId`: o relato do computador, com os pedidos da pessoa na resposta. */
export function programReportRoute(machines: MachinesUseCase): ApiRoute<MachineReportResult> {
  return { ...programReportOperation, handler: ({ actor, params, body }) => machines.report(actor.userId, params.machineId ?? "", body) };
}

/** `GET /api/local-models/:machineId/orders`: o long poll das ordens. */
export function programOrdersRoute(turns: MachineTurnsUseCase): ApiStreamRoute {
  return { ...programOrdersOperation, stream: ({ actor, params }, signal) => turns.orderFrames(actor.userId, params.machineId ?? "", signal) };
}

/** `POST /api/local-models/:machineId/orders/:orderId/accept`: o "sim" da API. */
export function programAcceptRoute(turns: MachineTurnsUseCase): ApiRoute<MachineOrderAcceptance> {
  return { ...programAcceptOperation, handler: ({ actor, params }) => turns.accept(actor.userId, params.machineId ?? "", params.orderId ?? "") };
}

/** `PUT /api/local-models/:machineId/sessions/:sessionId`: a resposta que o computador esta escrevendo. */
export function programTurnRoute(turns: MachineTurnsUseCase): ApiRoute<LocalChatReportResult> {
  return {
    ...programTurnOperation,
    handler: ({ actor, params, body }) => turns.reportTurn(actor.userId, params.machineId ?? "", params.sessionId ?? "", body),
  };
}
