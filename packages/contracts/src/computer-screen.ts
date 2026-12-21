/**
 * A tela do computador da pessoa vista pelo app (ADR 0065). Quem e a pessoa vem so da sessao: nenhum pedido leva o id de ninguem nem
 * de um computador.
 *
 * 1. `GET /api/computer/screen`: como a tela esta.
 * 2. `POST /api/computer/screen-ticket` (o auth): um bilhete de uso unico, que vale segundos, preso a um cookie so deste pedido.
 * 3. WebSocket em `/api/computer/screen`, com os subprotocolos `binary` e `bilhete.<bilhete>`: o fluxo RFB, so de leitura.
 */
import { z } from "zod";

export const COMPUTER_SCREEN_PATH = "/api/computer/screen";
export const COMPUTER_SCREEN_TICKET_PATH = "/api/computer/screen-ticket";
/** O bilhete vai num subprotocolo, nao na URL: URL entra em log de proxy. */
export const SCREEN_TICKET_PROTOCOL_PREFIX = "bilhete.";
export const SCREEN_PROTOCOL = "binary";

/** Por que nao ha tela: nada configurado, o box local do dono (sem tela), ou o computador nao respondeu. */
export const computerScreenStateSchema = z.object({
  state: z.enum(["ready", "starting", "unavailable"]),
  reason: z.enum(["not_configured", "local_mode", "unreachable"]).optional(),
});
export type ComputerScreenState = z.infer<typeof computerScreenStateSchema>;

export interface ComputerScreenTicket {
  ticket: string;
}

/** As ferramentas do box que usam a tela: as do navegador e as da tela inteira. */
const SCREEN_TOOL = /^(browser|desktop)_/;
/** Uma delas chamada por um script do codemode. */
const SCREEN_CALL_IN_SCRIPT = /\b(browser|desktop)_[a-z_]+\s*\(/;

/** A chamada de ferramenta usa a tela do computador? A conversa mostra entao o atalho para ve-la. */
export function usesComputerScreen(toolName: string, args?: unknown): boolean {
  if (SCREEN_TOOL.test(toolName)) return true;
  return args !== undefined && SCREEN_CALL_IN_SCRIPT.test(JSON.stringify(args) ?? "");
}
