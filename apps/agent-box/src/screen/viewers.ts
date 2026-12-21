import type { IncomingMessage } from "node:http";
import { connect } from "node:net";
import type { Duplex } from "node:stream";
import { type WebSocket, WebSocketServer } from "ws";
import { type ControlViewer, type ScreenControl } from "./control";
import { RfbFilter } from "./rfb-filter";

/**
 * Quem esta vendo a tela (ADR 0065): cada WebSocket vira uma conexao propria no soquete do x11vnc, com o que o cliente manda
 * passando pelo filtro. Os quadros binarios sao o RFB; os de texto sao os pedidos de controle, e a resposta volta em texto, so a
 * quem pediu. So a conexao com o controle manda teclado e mouse. Nada do que passa aqui vai para log.
 */

export interface ViewersOptions {
  /** O soquete unix do x11vnc. */
  vncSocket: string;
  /** De quanto em quanto tempo o ping segue: a tela parada nao manda nada, e quem esta no meio derruba o que fica mudo. */
  pingMs?: number;
  /** Quantas telas abertas ao mesmo tempo. */
  maxViewers?: number;
  /** O controle da tela; sem ele ninguem assume. */
  control?: ScreenControl | undefined;
}

const PING_MS = 25_000;
const MAX_VIEWERS = 4;
/** O que o cliente manda e pequeno: pedidos de imagem e a lista de codificacoes. */
const MAX_CLIENT_MESSAGE = 64 * 1024;
/** Acima disto na fila do WebSocket, o x11vnc espera: um cliente lento nao enche a memoria do box. */
const MAX_BUFFERED = 4 * 1024 * 1024;

export class ScreenViewers {
  private readonly server = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_CLIENT_MESSAGE,
    perMessageDeflate: false,
    handleProtocols: (protocols) => (protocols.has("binary") ? "binary" : false),
  });

  constructor(private readonly options: ViewersOptions) {}

  get count(): number {
    return this.server.clients.size;
  }

  /** So depois de o chamador conferir quem e: aqui nao ha autenticacao. */
  accept(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    this.server.handleUpgrade(request, socket, head, (client) => this.serve(client));
  }

  /** Derruba quem esta vendo. */
  close(): void {
    for (const client of this.server.clients) client.terminate();
  }

  private serve(client: WebSocket): void {
    client.on("error", () => client.terminate());
    if (this.server.clients.size > (this.options.maxViewers ?? MAX_VIEWERS)) {
      client.close(1013, "too many viewers");
      return;
    }

    const vnc = connect(this.options.vncSocket);
    const { control } = this.options;
    const filter: RfbFilter = new RfbFilter(() => control?.canInput(viewer) === true);
    const viewer: ControlViewer = {
      notify: (state) => client.send(JSON.stringify({ type: "control", ...state })),
      releaseInput: () => {
        const released = filter.releaseInput();
        if (released.length > 0 && vnc.writable) vnc.write(released);
      },
    };
    let alive = true;
    const ping = setInterval(() => {
      if (!alive) return client.terminate();
      alive = false;
      client.ping();
    }, this.options.pingMs ?? PING_MS);
    client.on("pong", () => {
      alive = true;
    });

    vnc.on("data", (chunk) => {
      client.send(chunk, { binary: true }, () => {
        if (client.bufferedAmount <= MAX_BUFFERED) vnc.resume();
      });
      if (client.bufferedAmount > MAX_BUFFERED) vnc.pause();
    });
    // Sem x11vnc (a tela ainda subindo) ou com ele caindo: o cliente volta daqui a pouco.
    vnc.on("error", () => client.close(1013, "screen not ready"));
    vnc.on("close", () => client.close(1013, "screen closed"));
    client.on("message", (data, isBinary) => {
      const bytes = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as ArrayBuffer);
      if (!isBinary) {
        if (!ask(control, viewer, bytes)) client.close(1008, "not allowed");
        return;
      }
      let forward: Buffer;
      try {
        forward = filter.push(bytes);
      } catch {
        return client.close(1008, "not allowed");
      }
      if (forward.length > 0 && !vnc.destroyed) vnc.write(forward);
    });
    client.on("close", () => {
      clearInterval(ping);
      // O que ficou apertado solta antes de a conexao sair; o controle espera um pouco pela pagina antes de voltar ao agente.
      const released = filter.releaseInput();
      control?.disconnected(viewer);
      if (released.length > 0 && vnc.writable) vnc.end(released);
      else vnc.destroy();
    });
  }
}

/** Um pedido de controle, ou `false` quando o texto nao e um. */
function ask(control: ScreenControl | undefined, viewer: ControlViewer, bytes: Buffer): boolean {
  let message: { type?: unknown; token?: unknown };
  try {
    message = JSON.parse(bytes.toString("utf8")) as typeof message;
  } catch {
    return false;
  }
  const { type, token } = message ?? {};
  if (type !== "control.take" && type !== "control.release" && !(type === "control.resume" && typeof token === "string")) return false;
  if (!control) viewer.notify({ state: "viewing" });
  else if (type === "control.take") control.take(viewer);
  else if (type === "control.release") control.release(viewer);
  else control.resume(viewer, token as string);
  return true;
}
