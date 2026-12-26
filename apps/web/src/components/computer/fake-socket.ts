/** SO PARA TESTES: o WebSocket da tela, sem rede. O noVNC falso nao o le; o teste fala pelo box. */
export class FakeSocket extends EventTarget {
  static opened: FakeSocket[] = [];
  readyState = 0;
  readonly sent: string[] = [];

  constructor(
    readonly url: string,
    readonly protocols: string[],
  ) {
    super();
    FakeSocket.opened.push(this);
  }

  send(data: string) {
    this.sent.push(data);
  }

  close() {
    this.readyState = 3;
  }

  /** A ligacao abriu. */
  open() {
    this.readyState = 1;
    this.dispatchEvent(new Event("open"));
  }

  /** O box mandou um quadro: texto (o controle) ou bytes (o fluxo RFB). */
  receive(data: unknown) {
    this.dispatchEvent(new MessageEvent("message", { data: typeof data === "object" && !(data instanceof ArrayBuffer) ? JSON.stringify(data) : data }));
  }
}
