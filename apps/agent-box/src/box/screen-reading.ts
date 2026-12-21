/**
 * O que uma ferramenta da tela faz com a leitura que o agente tem dela. Depois de a pessoa devolver a tela, uma acao (clicar,
 * digitar, navegar...) so passa de novo quando a execucao a le. O que nao esta nas listas e acao: a duvida recusa.
 */

export type ScreenToolKind = "reading" | "passive" | "action";

/** Mostram a tela como ela esta: valem como leitura nova. */
const READINGS: ReadonlySet<string> = new Set(["browser_snapshot", "browser_take_screenshot", "desktop_snapshot", "desktop_screenshot", "desktop_find"]);
/** Nao mexem em nada nem mostram a tela: passam mesmo com a leitura velha, e nao a renovam. */
const PASSIVE: ReadonlySet<string> = new Set([
  "browser_console_messages",
  "browser_network_requests",
  "browser_network_request",
  "browser_wait_for",
  "desktop_wait",
  "desktop_get",
  "desktop_list_apps",
  "desktop_list_windows",
  "desktop_skills_get",
]);

export function screenToolKind(name: string, args: unknown): ScreenToolKind {
  if (READINGS.has(name)) return "reading";
  if (PASSIVE.has(name)) return "passive";
  if (name === "browser_tabs" && (args as { action?: unknown } | null)?.action === "list") return "passive";
  return "action";
}

/** A resposta de uma acao feita sobre uma leitura de antes de a pessoa usar a tela. */
export const STALE_SCREEN_MESSAGE =
  "A pessoa assumiu a tela e depois a devolveu: nada foi feito, porque a sua leitura dela ficou velha. Leia a tela de novo (browser_snapshot, browser_take_screenshot, desktop_snapshot ou desktop_screenshot) antes de agir.";

/** A resposta da chamada que foi cancelada ainda na fila. */
export const CANCELLED_WHILE_WAITING_MESSAGE = "A execução foi encerrada enquanto esperava a pessoa devolver a tela: nada foi feito.";
