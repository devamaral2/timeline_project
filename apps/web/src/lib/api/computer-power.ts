import { COMPUTER_WAKE_PATH, type ComputerPowerState } from "@repo/contracts/computer-power";
import { apiRequest } from "./client-request";

/**
 * Liga o computador de quem está na sessão e diz como ele está (ADR 0064). A rota é do auth, não do catálogo da API. Cada chamada
 * também conta como uso: quem para de chamar deixa o computador dormir. Com `retry`, o que não ligou é tentado na hora.
 */
export function wakeComputer(retry = false): Promise<ComputerPowerState> {
  return apiRequest<ComputerPowerState>("POST", COMPUTER_WAKE_PATH, { body: retry ? { retry: true } : {} });
}
