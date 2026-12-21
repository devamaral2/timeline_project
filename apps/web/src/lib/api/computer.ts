import { COMPUTER_SCREEN_TICKET_PATH, type ComputerScreenState, type ComputerScreenTicket } from "@repo/contracts/computer-screen";
import { apiRequest } from "./client-request";

/** Rota que cada funcao desta area chama, no formato do catalogo da API. `route-coverage.test.ts` confere. */
export const computerRoutes = {
  getComputerScreenState: "GET /api/computer/screen",
} as const;

/** Como esta a tela do computador de quem esta na sessao. */
export function getComputerScreenState(): Promise<ComputerScreenState> {
  return apiRequest<ComputerScreenState>("GET", "/api/computer/screen");
}

/**
 * O bilhete de uso unico para abrir o WebSocket da tela. A rota e do auth, nao do catalogo da API, e a resposta vem com o cookie
 * que o bilhete exige.
 */
export function createComputerScreenTicket(): Promise<ComputerScreenTicket> {
  return apiRequest<ComputerScreenTicket>("POST", COMPUTER_SCREEN_TICKET_PATH);
}
