import type { MachineModelRequestInput, MachineRequestAction, MachineRequestResult, MachinesDto } from "@repo/contracts";
import { apiRequest } from "./client-request";

/** Rota que cada funcao desta area chama, no formato do catalogo da API. `route-coverage.test.ts` confere. */
export const machinesRoutes = {
  listMachines: "GET /api/ai/machines",
  requestMachineModel: "PUT /api/ai/machines/{machineId}/models/{modelId}/request",
  removeMachine: "DELETE /api/ai/machines/{machineId}",
} as const;

/** Os computadores da pessoa e, de cada um, se esta ligado e o que ha de cada programa (ticket #526). O relato e do app do computador. */
export function listMachines(): Promise<MachinesDto> {
  return apiRequest<MachinesDto>("GET", "/api/ai/machines");
}

/** Esquece o computador: se o app dele segue aberto, o proximo sinal o poe de volta. */
export function removeMachine(id: string): Promise<void> {
  return apiRequest<void>("DELETE", `/api/ai/machines/${encodeURIComponent(id)}`);
}

/**
 * Pede de longe, ao computador, que baixe um modelo ou pare o download (ticket #532). O modelo é o que o próprio computador
 * relatou: o pedido leva só a ação. O computador o lê no próximo relato; repetir o mesmo pedido devolve o mesmo.
 */
export function requestMachineModel(machineId: string, modelId: string, action: MachineRequestAction): Promise<MachineRequestResult> {
  const body: MachineModelRequestInput = { action };
  return apiRequest<MachineRequestResult>("PUT", `/api/ai/machines/${encodeURIComponent(machineId)}/models/${encodeURIComponent(modelId)}/request`, { body });
}
