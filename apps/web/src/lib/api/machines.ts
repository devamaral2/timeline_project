import type { MachinesDto } from "@repo/contracts";
import { apiRequest } from "./client-request";

/** Rota que cada funcao desta area chama, no formato do catalogo da API. `route-coverage.test.ts` confere. */
export const machinesRoutes = {
  listMachines: "GET /api/ai/machines",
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
