import type { MachineFoldersDto, MachineGenerationJob, MachineGenerationReceipt, MachineReportResult, MachineRequestResult, MachinesDto, OpenedMachineFolderDto } from "@repo/contracts";
import { MACHINE_REPORT_BODY_LIMIT_BYTES } from "@repo/contracts";
import { LOCAL_CHAT_REPORT_BODY_LIMIT_BYTES } from "@repo/contracts/device-key";
import { LOCAL_CHAT_LIMITS } from "@repo/contracts/schemas";
import type { ApiRoute, ApiRouteOperation, ApiStreamRoute } from "../../http/api-route";
import type { MachineFoldersUseCase } from "./machine-folders.usecase";
import type { MachineGenerationsUseCase } from "./machine-generations.usecase";
import type { MachineOrdersUseCase } from "./machine-orders.usecase";
import type { MachinesUseCase } from "./machines.usecase";

const session = { authentication: "gateway-session", sessionOnly: true } as const;

export const listMachinesOperation = { method: "GET", path: "/api/ai/machines", status: 200, ...session } as const satisfies ApiRouteOperation;
export const reportMachineOperation = {
  method: "PUT", path: "/api/ai/machines/:machineId", status: 200, bodyLimit: MACHINE_REPORT_BODY_LIMIT_BYTES, ...session,
} as const satisfies ApiRouteOperation;
export const removeMachineOperation = { method: "DELETE", path: "/api/ai/machines/:machineId", status: 204, ...session } as const satisfies ApiRouteOperation;

/** `GET /api/ai/machines`: os computadores da pessoa, com se estao ligados e o ultimo sinal. */
export function listMachinesRoute(machines: MachinesUseCase): ApiRoute<MachinesDto> {
  return { ...listMachinesOperation, handler: ({ actor }) => machines.list(actor.userId) };
}

/** `PUT /api/ai/machines/:machineId`: o app do computador relata a maquina e os programas; repetir nao duplica. */
export function reportMachineRoute(machines: MachinesUseCase): ApiRoute<MachineReportResult> {
  return { ...reportMachineOperation, handler: ({ actor, params, body }) => machines.report(actor.userId, params.machineId ?? "", body) };
}

/** `PUT /api/ai/machines/:machineId/models/:modelId/request`: a pessoa pede de longe baixar, parar ou apagar; o corpo e so `{action}`. */
export const requestMachineModelOperation = { method: "PUT", path: "/api/ai/machines/:machineId/models/:modelId/request", status: 200, ...session } as const satisfies ApiRouteOperation;

/** `PUT /api/ai/machines/:machineId/models/:modelId/request`: grava o desejo, que o app le no proximo relato; repetir devolve o mesmo. */
export function requestMachineModelRoute(machines: MachinesUseCase): ApiRoute<MachineRequestResult> {
  return {
    ...requestMachineModelOperation,
    handler: ({ actor, params, body }) => machines.request(actor.userId, params.machineId ?? "", params.modelId ?? "", body),
  };
}

/** `DELETE /api/ai/machines/:machineId`: so a dona remove. */
export function removeMachineRoute(machines: MachinesUseCase): ApiRoute<void> {
  return { ...removeMachineOperation, handler: ({ actor, params }) => machines.remove(actor.userId, params.machineId ?? "") };
}

/**
 * `GET /api/ai/machines/:machineId/orders`: o long poll do app do computador, como SSE. Cada frame `data:` e uma ordem; a resposta
 * acaba na primeira ordem ou em cerca de 25 s sem nenhuma, e o app chama de novo. Fora do teto de streams por pessoa (`longPoll`).
 */
export const streamMachineOrdersOperation = {
  method: "GET",
  path: "/api/ai/machines/:machineId/orders",
  status: 200,
  longPoll: true,
  ...session,
} as const satisfies ApiRouteOperation;

export function streamMachineOrdersRoute(orders: MachineOrdersUseCase): ApiStreamRoute {
  return {
    ...streamMachineOrdersOperation,
    stream: ({ actor, params }, signal) => orders.orderFrames(actor.userId, params.machineId ?? "", signal),
  };
}

/** `POST /api/ai/machines/:machineId/folders`: as pastas dentro de uma do computador ligado (ADR 0102). E POST porque o caminho vai no corpo, fora dos logs de acesso. */
export const listMachineFoldersOperation = { method: "POST", path: "/api/ai/machines/:machineId/folders", status: 200, ...session } as const satisfies ApiRouteOperation;

export function listMachineFoldersRoute(folders: MachineFoldersUseCase): ApiRoute<MachineFoldersDto> {
  return { ...listMachineFoldersOperation, handler: ({ actor, params, body }) => folders.list(actor.userId, params.machineId ?? "", body) };
}

/** `POST /api/ai/machines/:machineId/folders/open`: a pasta vira um projeto ligado a ela naquele computador. */
export const openMachineFolderOperation = { method: "POST", path: "/api/ai/machines/:machineId/folders/open", status: 200, ...session } as const satisfies ApiRouteOperation;

export function openMachineFolderRoute(folders: MachineFoldersUseCase): ApiRoute<OpenedMachineFolderDto> {
  return { ...openMachineFolderOperation, handler: ({ actor, params, body }) => folders.open(actor.userId, params.machineId ?? "", body) };
}

/** `POST /api/ai/machines/:machineId/folders/:requestId/answer`: a resposta do app do computador a um pedido que ainda espera. */
export const answerMachineFolderOperation = { method: "POST", path: "/api/ai/machines/:machineId/folders/:requestId/answer", status: 204, ...session } as const satisfies ApiRouteOperation;

export function answerMachineFolderRoute(folders: MachineFoldersUseCase): ApiRoute<void> {
  return { ...answerMachineFolderOperation, handler: ({ actor, params, body }) => folders.answer(actor.userId, params.machineId ?? "", params.requestId ?? "", body) };
}

/** `POST /api/ai/machines/:machineId/generations/:generationId/claim`: o app pega o que o agente pediu a um modelo dele (ADR 0107); so o primeiro leva. */
export const claimMachineGenerationOperation = {
  method: "POST", path: "/api/ai/machines/:machineId/generations/:generationId/claim", status: 200, ...session,
} as const satisfies ApiRouteOperation;

export function claimMachineGenerationRoute(generations: MachineGenerationsUseCase): ApiRoute<MachineGenerationJob> {
  return { ...claimMachineGenerationOperation, handler: ({ actor, params }) => generations.claim(actor.userId, params.machineId ?? "", params.generationId ?? "") };
}

/** `POST /api/ai/machines/:machineId/generations/:generationId/output`: um pedaco do que o modelo escreveu; `wanted: false` manda o app parar. */
export const writeMachineGenerationOperation = {
  method: "POST", path: "/api/ai/machines/:machineId/generations/:generationId/output", status: 200, ...session,
} as const satisfies ApiRouteOperation;

export function writeMachineGenerationRoute(generations: MachineGenerationsUseCase): ApiRoute<MachineGenerationReceipt> {
  return {
    ...writeMachineGenerationOperation,
    handler: ({ actor, params, body }) => generations.output(actor.userId, params.machineId ?? "", params.generationId ?? "", body),
  };
}
