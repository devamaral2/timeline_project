import type { ComputerPowerState } from "@repo/contracts/computer-power";
import type { ComputerUseKind } from "../user-box/computer-uses.repository";
import { COMPUTER_LEASE_RENEW_MS, type ComputerLifecycle, type ComputerStatus } from "../user-box/computer-lifecycle";

/** O ciclo de vida, quando a instalacao tem o box-controller; sem ele nada liga nem desliga aqui. */
export type ComputerSource = () => Pick<ComputerLifecycle, "use" | "release"> | undefined;

/** Como o computador esta para quem o pediu, e o endereco dele quando esta ligado. */
export type ComputerAnswer = ComputerPowerState & { address?: string };

/**
 * `pausing` e a fila sem motivo sao um computador a caminho de ligar. `paused` depois de um pedido so acontece com quem nao pode
 * usar (suspensa, desativada ou inexistente): para ela o computador nao liga.
 */
export function powerOf(status: ComputerStatus | undefined): ComputerAnswer {
  if (!status) return { state: "start_failed" };
  const counts = { awake: status.awake, max: status.max };
  if (status.state === "running") return { state: "running", ...counts, ...(status.address ? { address: status.address } : {}) };
  if (status.state === "waking") return { state: "waking", ...counts };
  if (status.reason === "start_failed" || status.state === "paused") return { state: "start_failed", ...counts };
  return { state: status.state === "waiting" && status.reason === "limit" ? "waiting" : "waking", ...counts };
}

/** Registra ou renova o uso e responde como o computador ficou. */
export async function useComputer(
  computers: ComputerSource,
  use: { userId: string; useId: string; kind: ComputerUseKind; retry?: boolean },
): Promise<ComputerAnswer> {
  const lifecycle = computers();
  if (!lifecycle) return { state: "unmanaged" };
  return powerOf(await lifecycle.use(use.userId, use.useId, use.kind, { retry: use.retry === true }));
}

/** O uso de quem entrou na propria conta e abriu a tela: um por sessao. */
export const screenUseId = (sessionId: string): string => `screen:${sessionId}`;

/**
 * Uma tela aberta impede a pausa, mesmo de um cliente que nao repete o pedido: o auth a ve abrir e fechar. Devolve como parar de
 * renovar; o uso vence sozinho.
 */
export function keepAwakeWhileOpen(computers: ComputerSource, identity: { userId: string; sessionId: string }, renewMs = COMPUTER_LEASE_RENEW_MS): () => void {
  const renew = () =>
    void useComputer(computers, { userId: identity.userId, useId: screenUseId(identity.sessionId), kind: "screen" }).catch((error: unknown) =>
      process.stderr.write(`[user-box] nao renovou o uso de uma tela: ${error instanceof Error ? error.message : String(error)}\n`),
    );
  renew();
  const timer = setInterval(renew, renewMs);
  timer.unref();
  return () => clearInterval(timer);
}
