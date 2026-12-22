import { request as httpRequest, type IncomingMessage, type Server } from "node:http";
import type { Duplex } from "node:stream";
import { COMPUTER_SCREEN_PATH, SCREEN_PROTOCOL } from "@repo/contracts/computer-screen";
import type { AuthPublicKeys } from "@repo/runtime/auth-badge";
import { SCREEN_CREDENTIAL_HEADER } from "@repo/runtime/screen-token";
import type { ScreenBoxDirectory } from "../../api-core/computer/computer-screen-box";
import { authenticateRequest, headerReader, verifyBadge } from "../request-identity/gateway-identity";

/**
 * A ponte da tela: o auth troca o bilhete e chega aqui com a identidade da sessao e a credencial da tela que ele assinou; a API
 * abre o WebSocket no box daquela pessoa, repassa a credencial e liga os dois soquetes, sem olhar o que passa. Nada disso vai para log.
 */

/** Os unicos cabecalhos do cliente que seguem para o box: o aperto de mao do WebSocket. */
const FORWARDED = ["sec-websocket-key", "sec-websocket-version"] as const;
const CONNECT_TIMEOUT_MS = 10_000;

export interface ScreenUpgradeOptions {
  boxes: ScreenBoxDirectory;
  /** As chaves publicas do auth: o aperto de mao leva o cracha que o auth assinou para `GET` da tela (ADR 0070). */
  authKeys: AuthPublicKeys;
  badgeClock?: () => number;
}

/** Instala o ouvinte; devolve quem o tira e derruba as telas abertas (o servidor nao fecha com elas de pe). */
export function attachScreenUpgrade(server: Server, options: ScreenUpgradeOptions): () => void {
  const open = new Set<Duplex>();
  const track = (socket: Duplex) => {
    open.add(socket);
    socket.once("close", () => open.delete(socket));
  };

  const onUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer): void => {
    socket.on("error", () => socket.destroy());
    // O servidor HTTP aceita meia conexao; num WebSocket, o fim de um lado e o fim dos dois.
    socket.once("end", () => socket.destroy());
    track(socket);
    if ((request.url ?? "").split("?")[0] !== COMPUTER_SCREEN_PATH) return void socket.destroy();
    // So o cracha diz quem pede, e a rejeicao derruba o soquete: nada do que o cliente escreveu conta.
    void verifyBadge({ method: request.method ?? "", url: request.url ?? "", headers: request.headers }, options.authKeys, options.badgeClock)
      .then((claims) => {
        const actor = authenticateRequest("gateway-session", claims);
        // So a sessao de uma pessoa: nem link da agenda, nem chave de acesso, nem chave de dispositivo.
        if (actor.credential !== "session" || socket.destroyed) return void socket.destroy();
        connect(request, socket, head, actor.userId);
      })
      .catch(() => socket.destroy());
  };

  const connect = (request: IncomingMessage, socket: Duplex, head: Buffer, userId: string): void => {
    // Lida so depois de o cracha ser conferido: o cabecalho so vale vindo do auth.
    const credential = headerReader(request.headers)(SCREEN_CREDENTIAL_HEADER);
    const url = options.boxes.resolve(userId);
    if (!url || !credential) return void socket.destroy();

    const headers: Record<string, string> = { connection: "Upgrade", upgrade: "websocket", "sec-websocket-protocol": SCREEN_PROTOCOL, authorization: `Bearer ${credential}` };
    for (const name of FORWARDED) {
      const value = request.headers[name];
      if (typeof value === "string") headers[name] = value;
    }
    const upstream = httpRequest(new URL("/v1/screen", url), { headers });
    const timeout = setTimeout(() => upstream.destroy(), CONNECT_TIMEOUT_MS);
    upstream.once("upgrade", (response, boxSocket, boxHead) => {
      clearTimeout(timeout);
      track(boxSocket);
      const lines = [`HTTP/1.1 101 Switching Protocols`];
      for (const [name, value] of Object.entries(response.headers)) {
        for (const item of Array.isArray(value) ? value : [value]) if (item !== undefined) lines.push(`${name}: ${item}`);
      }
      socket.write(`${lines.join("\r\n")}\r\n\r\n`);
      if (boxHead.length > 0) socket.write(boxHead);
      if (head.length > 0) boxSocket.write(head);
      boxSocket.on("error", () => socket.destroy());
      // Um lado que fecha leva o outro.
      boxSocket.once("close", () => socket.destroy());
      socket.once("close", () => boxSocket.destroy());
      boxSocket.pipe(socket).pipe(boxSocket);
    });
    // O box recusou, ou nao ha box: como no proxy do chat, o soquete cai.
    upstream.once("response", (response) => {
      clearTimeout(timeout);
      response.resume();
      socket.destroy();
    });
    upstream.once("error", () => {
      clearTimeout(timeout);
      socket.destroy();
    });
    socket.once("close", () => upstream.destroy());
    upstream.end();
  };

  server.on("upgrade", onUpgrade);
  return () => {
    server.off("upgrade", onUpgrade);
    for (const socket of open) socket.destroy();
  };
}
