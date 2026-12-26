import type RFB from "@novnc/novnc";
import { type ComputerScreenControl, type ComputerScreenControlRequest, computerScreenControlSchema } from "@repo/contracts/computer-screen";

/**
 * O controle da tela visto pela página (#438). Vai em quadros de texto no mesmo WebSocket do fluxo RFB, que o noVNC nunca vê.
 * Quem julga é o box: o mouse e o teclado só ligam aqui quando ele confirma, e desligam assim que se pede para devolver.
 */
export type ControlView = { state: "viewing"; reason?: ComputerScreenControl["reason"] } | { state: "waiting" } | { state: "controlling" };

export class ScreenControlSession {
  private socket: WebSocket | undefined;
  private screen: RFB | undefined;
  /** O passe do controle que esta página tem: com ele uma reconexão o retoma. Sem controle, não há. */
  private token: string | undefined;

  constructor(private readonly onChange: (view: ControlView) => void) {}

  /** O WebSocket de uma ligação nova, já separando o controle do fluxo que o noVNC lê. */
  open(url: string, protocols: string[]): WebSocket {
    const socket = new WebSocket(url, protocols);
    this.socket = socket;
    this.screen = undefined;
    this.onChange({ state: "viewing" });
    // Registrados antes do noVNC: o quadro de texto para aqui.
    socket.addEventListener("message", (event: MessageEvent) => {
      if (typeof event.data !== "string") return;
      event.stopImmediatePropagation();
      if (socket === this.socket) this.receive(event.data);
    });
    socket.addEventListener("open", () => {
      if (socket === this.socket && this.token) this.send({ type: "control.resume", token: this.token });
    });
    return socket;
  }

  /** A tela do noVNC desta ligação: nasce só para ver. */
  attach(screen: RFB): void {
    this.screen = screen;
    this.apply(false);
  }

  take(): void {
    this.send({ type: "control.take" });
  }

  release(): void {
    // Antes de o box responder nada mais sai daqui, e uma reconexão não retoma o que se devolveu.
    this.token = undefined;
    this.apply(false);
    this.send({ type: "control.release" });
  }

  private send(request: ComputerScreenControlRequest): void {
    if (this.socket?.readyState === 1) this.socket.send(JSON.stringify(request));
  }

  private receive(data: string): void {
    let message: ComputerScreenControl;
    try {
      message = computerScreenControlSchema.parse(JSON.parse(data));
    } catch {
      return;
    }
    if (message.state === "controlling") this.token = message.token;
    if (message.state === "viewing") this.token = undefined;
    this.apply(message.state === "controlling");
    this.onChange(message.state === "viewing" ? { state: "viewing", ...(message.reason ? { reason: message.reason } : {}) } : { state: message.state });
  }

  private apply(controlling: boolean): void {
    const screen = this.screen;
    if (!screen) return;
    screen.viewOnly = !controlling;
    screen.focusOnClick = controlling;
    // O teclado já vai para a tela, sem precisar clicar nela antes.
    if (controlling) screen.focus();
  }
}
