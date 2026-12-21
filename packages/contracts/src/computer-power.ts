/**
 * Ligar o computador da propria pessoa pelo app (ADR 0064). Quem e a pessoa vem so da sessao.
 *
 * `POST /api/computer/wake` (o auth) pede o computador ligado e responde como ele esta. A pagina do computador repete o pedido
 * enquanto esta aberta: e o que renova o uso e impede a pausa. `retry` tenta na hora o que nao ligou.
 */
import { z } from "zod";

export const COMPUTER_WAKE_PATH = "/api/computer/wake";

/** `unmanaged`: a instalacao nao liga nem desliga computadores (desenvolvimento, modo local): a tela segue sozinha. */
export const computerPowerStates = ["running", "waking", "waiting", "start_failed", "unmanaged"] as const;

export const computerPowerStateSchema = z.object({
  state: z.enum(computerPowerStates),
  /** Quantos computadores estao ligados e o maximo; com `waiting` diz por que espera. */
  awake: z.number().int().min(0).optional(),
  max: z.number().int().min(1).optional(),
});
export type ComputerPowerState = z.infer<typeof computerPowerStateSchema>;

export const computerWakeRequestSchema = z.strictObject({ retry: z.boolean().optional() });
export type ComputerWakeRequest = z.infer<typeof computerWakeRequestSchema>;
