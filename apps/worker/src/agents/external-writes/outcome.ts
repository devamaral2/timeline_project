import type { PiMcp } from "../general-agent/mcp/pi-mcp";
import { VaultKeyRefusedError } from "../run-keys/run-keys";

/**
 * Depois que a chamada de escrita chega ao servidor, so a recusa clara prova que nada valeu (ADR 0095). Prazo, conexao caida,
 * erro interno e resposta que nao se entende deixam o resultado desconhecido.
 */

/** O `isError` que conta um prazo, uma queda ou um 5xx do servico: o servidor repassa a falha, e ela pode ter valido. */
const UNCERTAIN_TEXT =
  /\b(?:GET|POST|PUT|PATCH|DELETE) \S+: 5\d\d\b|status code: 5\d\d\b|\b(?:internal server error|bad gateway|service unavailable|gateway time-?out)\b|deadline exceeded|i\/o timeout|timed out|connection reset|broken pipe|unexpected EOF|something went wrong while executing your query/i;

/** O codigo do JSON-RPC para o pedido que o servidor nem comecou a atender: metodo que nao existe e parametro recusado. */
const REFUSAL_CODES: ReadonlySet<number> = new Set([-32601, -32602]);

/** O `isError` que e uma recusa: o servico disse que nao fez. */
export class ToolRefusedError extends Error {}

export const saysUncertain = (text: string): boolean => UNCERTAIN_TEXT.test(text);

/** O `isError` como erro, ja dizendo se e uma recusa. */
export const toolError = (message: string): Error => (saysUncertain(message) ? new Error(message) : new ToolRefusedError(message));

export function isClearRefusal(error: unknown, mcp: PiMcp): boolean {
  if (error instanceof ToolRefusedError || error instanceof VaultKeyRefusedError) return true;
  if (error instanceof mcp.McpHttpError) return error.status >= 400 && error.status < 500 && error.status !== 408;
  return error instanceof mcp.McpError && REFUSAL_CODES.has(error.code);
}
