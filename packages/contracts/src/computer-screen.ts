/**
 * A tela do computador da pessoa vista pelo app (ADR 0065). Quem e a pessoa vem so da sessao: nenhum pedido leva o id de ninguem nem
 * de um computador.
 *
 * 1. `GET /api/computer/screen`: como a tela esta.
 * 2. `POST /api/computer/screen-ticket` (o auth): um bilhete de uso unico, que vale segundos, preso a um cookie so deste pedido.
 * 3. WebSocket em `/api/computer/screen`, com os subprotocolos `binary` e `bilhete.<bilhete>`: nos quadros binarios, o fluxo RFB.
 *
 * A conexao nasce so de leitura: o box descarta mouse e teclado dela. Para usar a tela, ela pede o controle em quadros de TEXTO
 * (JSON) no mesmo WebSocket (#438). Quem julga e o box:
 * - `control.take`: assume (um controle por vez: quem assume tira o de quem o tinha). O agente termina a acao em andamento antes.
 * - `control.resume` com o `token` recebido: reassume depois de uma reconexao, dentro do prazo que o box espera.
 * - `control.release`: devolve a tela ao agente.
 * O box responde `{"type":"control"}` com o estado, e so escreve quadro de texto a quem ja lhe mandou um.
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

/** O pedido da conexao da tela ao box, num quadro de texto. */
export type ComputerScreenControlRequest = { type: "control.take" } | { type: "control.resume"; token: string } | { type: "control.release" };

/**
 * O que o box responde sobre o controle desta conexao. `viewing`: so olha (`reason`: ela devolveu, outra conexao tomou, ou o prazo
 * de reconexao venceu). `waiting`: pediu e espera o agente terminar a acao. `controlling`: o mouse e o teclado sao dela; o `token`
 * serve para o `control.resume`.
 */
export const computerScreenControlSchema = z.object({
  type: z.literal("control"),
  state: z.enum(["viewing", "waiting", "controlling"]),
  reason: z.enum(["released", "taken", "expired"]).optional(),
  token: z.string().min(1).optional(),
});
export type ComputerScreenControl = z.infer<typeof computerScreenControlSchema>;

/**
 * Os recados do box a ferramenta da tela que esperou a pessoa. Sao textos do produto, sem nada de fora: o worker os entrega ao
 * agente sem passar pela conferencia de conteudo, e so quando o texto e exatamente um deles. O box repete os dois
 * (`apps/agent-box/src/box/screen-reading.ts`); `test/general-agent` confere que sao iguais.
 */
export const SCREEN_STALE_MESSAGE =
  "A pessoa assumiu a tela e depois a devolveu: nada foi feito, porque a sua leitura dela ficou velha. Leia a tela de novo (browser_snapshot, browser_take_screenshot, desktop_snapshot ou desktop_screenshot) antes de agir.";
export const SCREEN_WAIT_CANCELLED_MESSAGE = "A execução foi encerrada enquanto esperava a pessoa devolver a tela: nada foi feito.";

/** As ferramentas do box que usam a tela: as do navegador e as da tela inteira. */
const SCREEN_TOOL = /^(browser|desktop)_/;
/** Uma delas chamada por um script do codemode. */
const SCREEN_CALL_IN_SCRIPT = /\b(browser|desktop)_[a-z_]+\s*\(/;

/** A chamada de ferramenta usa a tela do computador? A conversa mostra entao o atalho para ve-la. */
export function usesComputerScreen(toolName: string, args?: unknown): boolean {
  if (SCREEN_TOOL.test(toolName)) return true;
  return args !== undefined && SCREEN_CALL_IN_SCRIPT.test(JSON.stringify(args) ?? "");
}
