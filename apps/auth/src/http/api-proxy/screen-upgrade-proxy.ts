import { request as httpRequest, type IncomingMessage, type Server } from "node:http";
import { request as httpsRequest } from "node:https";
import type { Socket } from "node:net";
import type { Duplex } from "node:stream";
import { COMPUTER_SCREEN_PATH, SCREEN_PROTOCOL, SCREEN_TICKET_PROTOCOL_PREFIX } from "@repo/contracts/computer-screen";
import { BADGE_HEADER } from "@repo/runtime/auth-badge";
import { SCREEN_CREDENTIAL_HEADER } from "@repo/runtime/screen-token";
import type { BadgeSigner } from "../../features/gateway-badge/issue-badge.usecase";
import type { AcceptsHost } from "../../common/public-hosts";
import type { ScreenIdentity, ScreenTickets } from "../../features/computer-screen/screen-tickets";
import { gatewayUrlOf } from "./gateway-path";

export interface UpgradeProxyLogger {
  warn(message: string): void;
}

/**
 * O WebSocket da tela do computador (ADR 0065): troca o bilhete pela identidade da sessao, assina a credencial da tela dela e
 * encaminha a API, que a leva ao box. A credencial so vale para abrir: a tela ja aberta nao depende dela nem da chave que a assinou.
 * Nada do que o cliente mandou segue alem do aperto de mao. Enquanto a tela esta aberta, a sessao e conferida de novo: sair da conta,
 * ser suspenso ou perder o papel a fecha. A recusa e a do proxy do chat: o soquete cai. Nem bilhete, nem credencial, nem imagem vao
 * para log.
 *
 * Este e o unico ouvinte de `upgrade` do auth, e o Fastify nao passa por ele: o caminho que nao e o da tela e o `Host` de fora
 * da lista fecham a conexao aqui.
 */

/** De quanto em quanto tempo as telas abertas conferem a sessao. */
export const SCREEN_RECHECK_MS = 2000;
const KEEP_ALIVE_MS = 30_000;
const FORWARDED = ["sec-websocket-key", "sec-websocket-version"] as const;

export interface ScreenUpgradeProxyOptions {
  apiServiceUrl: string;
  tickets: Pick<ScreenTickets, "consume">;
  /** Lanca quando a sessao, a conta ou o papel nao valem mais. */
  authorize(identity: ScreenIdentity): Promise<void>;
  /** A credencial da tela da pessoa, assinada pelo auth. */
  credential(userId: string): Promise<string>;
  /** Quem assina o cracha do aperto de mao (ADR 0070): a conexao aberta nao depende dele depois. */
  badges: BadgeSigner;
  recheckMs?: number;
  /** A mesma conferencia do `Host` das rotas (ADR 0083); sem ela, qualquer nome vale. */
  acceptsHost?: AcceptsHost;
  /** Chamado quando a tela abre; o que volta e chamado quando ela fecha (ADR 0064: uma tela aberta impede a pausa). */
  opened?(identity: ScreenIdentity): () => void;
  logger?: UpgradeProxyLogger;
}

interface OpenScreen {
  identity: ScreenIdentity;
  socket: Duplex;
}

export class ScreenUpgradeProxy {
  private readonly open = new Set<OpenScreen>();
  private timer: NodeJS.Timeout | undefined;
  private checking = false;

  constructor(private readonly options: ScreenUpgradeProxyOptions) {}

  attach(server: Server): void {
    server.on("upgrade", this.onUpgrade);
    this.timer = setInterval(() => void this.recheck(), this.options.recheckMs ?? SCREEN_RECHECK_MS);
    this.timer.unref();
  }

  /** Tira o ouvinte e derruba as telas abertas. */
  detach(server: Server): void {
    server.off("upgrade", this.onUpgrade);
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    for (const screen of this.open) screen.socket.destroy();
  }

  private readonly onUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer): void => {
    // Antes de qualquer recusa: um soquete sem ouvinte de erro que leva um `reset` derruba o processo.
    socket.on("error", () => socket.destroy());
    if (this.options.acceptsHost?.(request.headers.host) === false) return void socket.destroy();
    let pathname: string;
    try {
      pathname = gatewayUrlOf(request.url, "http://localhost").pathname;
    } catch {
      socket.destroy();
      return;
    }
    if (pathname !== COMPUTER_SCREEN_PATH) return void socket.destroy();
    // O servidor HTTP aceita meia conexao; num WebSocket, o fim de um lado e o fim dos dois.
    socket.once("end", () => socket.destroy());
    const offered = (request.headers["sec-websocket-protocol"] ?? "").split(",").map((value) => value.trim());
    const ticket = offered.find((value) => value.startsWith(SCREEN_TICKET_PROTOCOL_PREFIX))?.slice(SCREEN_TICKET_PROTOCOL_PREFIX.length);
    const identity = ticket ? this.options.tickets.consume(ticket, request.headers.cookie) : undefined;
    if (!identity) return void socket.destroy();

    const screen: OpenScreen = { identity, socket };
    this.open.add(screen);
    socket.once("close", () => this.open.delete(screen));
    void this.options
      .authorize(identity)
      .then(async () => {
        const credential = await this.options.credential(identity.userId);
        const badge = await this.options.badges.sign(
          { audience: "api", method: "GET", path: COMPUTER_SCREEN_PATH },
          { userId: identity.userId, credential: "session", sessionId: identity.sessionId },
        );
        this.forward(request, socket, head, identity, credential, badge);
      })
      .catch(() => socket.destroy());
  };

  private forward(request: IncomingMessage, socket: Duplex, head: Buffer, identity: ScreenIdentity, credential: string, badge: string): void {
    if (socket.destroyed) return;
    const target = new URL(COMPUTER_SCREEN_PATH, this.options.apiServiceUrl);
    const headers: Record<string, string> = {
      host: target.host,
      connection: "Upgrade",
      upgrade: "websocket",
      "sec-websocket-protocol": SCREEN_PROTOCOL,
      [BADGE_HEADER]: badge,
      [SCREEN_CREDENTIAL_HEADER]: credential,
    };
    for (const name of FORWARDED) {
      const value = request.headers[name];
      if (typeof value === "string") headers[name] = value;
    }
    const proxy = (target.protocol === "https:" ? httpsRequest : httpRequest)(target, { headers });
    socket.once("close", () => proxy.destroy());
    proxy.once("upgrade", (response, upstream, upstreamHead) => {
      const lines = ["HTTP/1.1 101 Switching Protocols"];
      for (const [name, value] of Object.entries(response.headers)) {
        for (const item of Array.isArray(value) ? value : [value]) if (item !== undefined) lines.push(`${name}: ${item}`);
      }
      socket.write(`${lines.join("\r\n")}\r\n\r\n`);
      if (upstreamHead.length > 0) socket.write(upstreamHead);
      if (head.length > 0) upstream.write(head);
      upstream.on("error", () => socket.destroy());
      upstream.once("close", () => socket.destroy());
      socket.once("close", () => upstream.destroy());
      // Um navegador que sumiu sem fechar (a maquina dormiu) derruba o soquete, e a tela deixa de contar como aberta.
      (socket as Partial<Socket>).setKeepAlive?.(true, KEEP_ALIVE_MS);
      const close = this.options.opened?.(identity);
      if (close) {
        if (socket.destroyed) close();
        else socket.once("close", close);
      }
      upstream.pipe(socket).pipe(upstream);
    });
    proxy.once("response", (response) => {
      (this.options.logger ?? console).warn(`API rejected the screen WebSocket with ${response.statusCode}`);
      response.resume();
      socket.destroy();
    });
    proxy.once("error", () => socket.destroy());
    proxy.end();
  }

  private async recheck(): Promise<void> {
    if (this.checking) return;
    this.checking = true;
    try {
      for (const screen of this.open) {
        try {
          await this.options.authorize(screen.identity);
        } catch {
          screen.socket.destroy();
        }
      }
    } finally {
      this.checking = false;
    }
  }
}
