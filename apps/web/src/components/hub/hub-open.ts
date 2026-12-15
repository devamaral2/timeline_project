/** Uma janela livre do dia, como a agenda a entrega ao chat. */
export interface FreeWindow {
  dayKey: string;
  startMs: number;
  endMs: number;
  minutes: number;
  /** A janela vai até o fim do dia, que se escreve “24:00”. */
  endsAtMidnight: boolean;
}

/**
 * A conversa (thread de chat) que o painel abre carregada: o "Abrir a conversa" da thread a pede. `runId` e a execucao da
 * thread cujo turno o chat rola e destaca (spec 364, ticket 367); `focus` e o "Responder", com o foco no campo de mensagem.
 * Sem eles, a conversa abre no fim.
 */
export interface HubOpenConversation {
  id: string;
  runId?: string;
  focus?: boolean;
}

/** O que acompanha o pedido de abrir o painel do chat. */
export interface HubOpenDetail {
  freeWindow?: FreeWindow;
  conversation?: HubOpenConversation;
  /** O "Nova conversa" de uma tela: o painel abre no chat inicial, sem retomar a última conversa. */
  fresh?: boolean;
}

/**
 * O pedido de abrir o painel "Buscar e criar" vindo de uma tela (tocar numa
 * janela livre da agenda, por exemplo). Quem escuta é o shell, dono do painel.
 */
export const hubOpenEvent = "braid:hub-open";

export function requestHubOpen(detail: HubOpenDetail = {}) {
  window.dispatchEvent(new CustomEvent<HubOpenDetail>(hubOpenEvent, { detail }));
}
