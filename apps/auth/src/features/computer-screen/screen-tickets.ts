import type { AuthenticatedActor } from "../../domain/users/user";
import type { Clock } from "../../common/clock";
import { generateSecretToken, hashSecretToken, secretTokensMatch } from "../../auth-core/security/secret-token";

/**
 * O bilhete da tela (ADR 0065): o navegador nao manda `Authorization` num WebSocket, entao a sessao pede antes um bilhete de uso
 * unico, que vale segundos e so abre a tela de quem o pediu. Cada bilhete sai preso a um cookie `HttpOnly` do mesmo pedido: levado a
 * outro navegador, nao abre nada. Fica na memoria: o auth e um processo so, e um bilhete perdido numa subida e pedido de novo.
 */

export const SCREEN_TICKET_TTL_MS = 15_000;
/** Quantos bilhetes por usar uma pessoa pode ter ao mesmo tempo. */
const MAX_PENDING_PER_USER = 10;
const COOKIE_PREFIX = "braid_screen_";

export interface ScreenIdentity {
  userId: string;
  sessionId: string;
}

export interface IssuedScreenTicket {
  ticket: string;
  cookie: { name: string; value: string; maxAgeSeconds: number };
}

interface Pending extends ScreenIdentity {
  secretHash: string;
  bindingHash: string;
  expiresAt: number;
}

function cookieValue(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return undefined;
}

export class ScreenTickets {
  private readonly pending = new Map<string, Pending>();

  constructor(
    private readonly clock: Clock,
    private readonly ttlMs: number = SCREEN_TICKET_TTL_MS,
  ) {}

  issue(actor: Pick<AuthenticatedActor, "userId" | "sessionId">): IssuedScreenTicket {
    this.sweep(actor.userId);
    const id = generateSecretToken(9);
    const secret = generateSecretToken();
    const binding = generateSecretToken();
    this.pending.set(id, {
      userId: actor.userId,
      sessionId: actor.sessionId,
      secretHash: hashSecretToken(secret),
      bindingHash: hashSecretToken(binding),
      expiresAt: this.clock.now().getTime() + this.ttlMs,
    });
    return { ticket: `${id}.${secret}`, cookie: { name: `${COOKIE_PREFIX}${id}`, value: binding, maxAgeSeconds: Math.ceil(this.ttlMs / 1000) } };
  }

  /**
   * De quem e o bilhete apresentado com os cookies do pedido, ou nada. O bilhete apresentado com o segredo certo sai da lista na
   * hora, mesmo recusado: ele ja circulou.
   */
  consume(ticket: string, cookieHeader: string | undefined): ScreenIdentity | undefined {
    const [id, secret, ...rest] = ticket.split(".");
    if (!id || !secret || rest.length > 0) return undefined;
    const entry = this.pending.get(id);
    if (!entry || !secretTokensMatch(hashSecretToken(secret), entry.secretHash)) return undefined;
    this.pending.delete(id);
    if (entry.expiresAt <= this.clock.now().getTime()) return undefined;
    const binding = cookieValue(cookieHeader, `${COOKIE_PREFIX}${id}`);
    if (!binding || !secretTokensMatch(hashSecretToken(binding), entry.bindingHash)) return undefined;
    return { userId: entry.userId, sessionId: entry.sessionId };
  }

  /** Tira os vencidos e, se a pessoa ja tem bilhetes demais, os mais velhos dela. */
  private sweep(userId: string): void {
    const now = this.clock.now().getTime();
    const mine: string[] = [];
    for (const [id, entry] of this.pending) {
      if (entry.expiresAt <= now) this.pending.delete(id);
      else if (entry.userId === userId) mine.push(id);
    }
    for (const id of mine.slice(0, Math.max(0, mine.length - MAX_PENDING_PER_USER + 1))) this.pending.delete(id);
  }
}
