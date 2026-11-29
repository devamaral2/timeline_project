/** Uma janela livre do dia, como a agenda a entrega ao chat do Hermes. */
export interface FreeWindow {
  dayKey: string;
  startMs: number;
  endMs: number;
  minutes: number;
  /** A janela vai até o fim do dia, que se escreve “24:00”. */
  endsAtMidnight: boolean;
}

/** A conversa (tarefa `chat`) que o painel abre carregada: o "Continuar de onde parou" do detalhe a pede. */
export interface HubOpenConversation {
  id: string;
  /** A conversa e do Hermes (o cartão da tarefa sabe; o rastro dos turnos não distingue o fallback do assistente). */
  hermes?: boolean;
}

/** O que acompanha o pedido de abrir o painel do Hermes. */
export interface HubOpenDetail {
  freeWindow?: FreeWindow;
  conversation?: HubOpenConversation;
}

/**
 * O pedido de abrir o painel "Buscar e criar" vindo de uma tela (tocar numa
 * janela livre da agenda, por exemplo). Quem escuta é o shell, dono do painel.
 */
export const hubOpenEvent = "braid:hub-open";

export function requestHubOpen(detail: HubOpenDetail = {}) {
  window.dispatchEvent(new CustomEvent<HubOpenDetail>(hubOpenEvent, { detail }));
}
