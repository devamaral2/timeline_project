import type { MachineReportResult, MachinesDto } from "@repo/contracts";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { MachinesUseCase } from "./machines.usecase";

const session = { authentication: "gateway-session", sessionOnly: true } as const;

export const listMachinesOperation = { method: "GET", path: "/api/ai/machines", status: 200, ...session } as const satisfies ApiRouteOperation;
/** O relato cabe em poucas centenas de bytes: o teto geral da API e do auth basta, e `machineReportSchema` limita cada campo. */
export const reportMachineOperation = { method: "PUT", path: "/api/ai/machines/:machineId", status: 200, ...session } as const satisfies ApiRouteOperation;
export const removeMachineOperation = { method: "DELETE", path: "/api/ai/machines/:machineId", status: 204, ...session } as const satisfies ApiRouteOperation;

/** `GET /api/ai/machines`: os computadores da pessoa, com se estao ligados e o ultimo sinal. */
export function listMachinesRoute(machines: MachinesUseCase): ApiRoute<MachinesDto> {
  return { ...listMachinesOperation, handler: ({ actor }) => machines.list(actor.userId) };
}

/** `PUT /api/ai/machines/:machineId`: o app do computador relata a maquina e os programas; repetir nao duplica. */
export function reportMachineRoute(machines: MachinesUseCase): ApiRoute<MachineReportResult> {
  return { ...reportMachineOperation, handler: ({ actor, params, body }) => machines.report(actor.userId, params.machineId ?? "", body) };
}

/** `DELETE /api/ai/machines/:machineId`: so a dona remove. */
export function removeMachineRoute(machines: MachinesUseCase): ApiRoute<void> {
  return { ...removeMachineOperation, handler: ({ actor, params }) => machines.remove(actor.userId, params.machineId ?? "") };
}
