/** O cliente VNC do noVNC (RFB, RFC 6143), que nao traz tipos. So o que a tela do computador usa. */
declare module "@novnc/novnc" {
  export default class RFB extends EventTarget {
    /** Um WebSocket ja aberto por quem chama vale no lugar do endereco: e por ele que o controle da tela passa (#438). */
    constructor(target: HTMLElement, urlOrChannel: string | WebSocket, options?: { wsProtocols?: string[]; shared?: boolean });
    viewOnly: boolean;
    scaleViewport: boolean;
    focusOnClick: boolean;
    background: string;
    disconnect(): void;
    focus(): void;
  }
}
