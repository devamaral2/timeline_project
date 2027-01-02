import type { Draft } from "./draft";
import type { Toast } from "./toast";

/** A conversa entre a aba e o service worker: a aba manda o que guardar, ele responde com o aviso. */
export const SAVE_PORT = "save";

export interface SaveRequest {
  tabId: number;
  draft: Draft;
}

export interface SaveReply {
  message: Toast;
  /** Ficou algo por guardar: o rascunho de onde a pessoa continua. */
  draft?: Draft;
}
