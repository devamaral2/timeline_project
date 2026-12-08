import type { WhatsAppBridgeReason, WhatsAppBridgeStatus } from "@repo/contracts";
import { chatKindOf } from "./whatsapp-reader";

/**
 * A ponte do WhatsApp (ADR 0038): mantem uma conexao Baileys so de leitura, guarda o texto das mensagens recebidas e
 * conta ao dono em que estado esta. Ela nao conhece a Baileys: o soquete real entra pela porta `WhatsAppSocketFactory`.
 * Nenhuma porta daqui envia mensagem, e o `WhatsAppSocketHandle` so sabe fechar.
 */

export type { WhatsAppBridgeReason, WhatsAppBridgeStatus };

export interface WhatsAppBridgeSnapshot {
  status: WhatsAppBridgeStatus;
  /** Desde quando a ponte esta neste estado. */
  since: Date;
  reason?: WhatsAppBridgeReason;
  /** O QR em texto, so enquanto `awaiting_qr`. Quem o mostra o desenha. */
  qr?: string;
}

/** Uma mensagem de texto recebida (ou escrita no celular da pessoa), como a ponte a guarda. */
export interface IncomingWhatsAppMessage {
  chatId: string;
  /** Identifica a mensagem dentro da conversa. */
  id: string;
  at: Date;
  fromMe: boolean;
  senderId: string;
  senderName?: string;
  /** O nome do grupo, quando a mensagem o traz. */
  chatName?: string;
  text: string;
}

/**
 * O nome que a mensagem da a conversa: o do grupo, quando ela o traz, ou o que a outra pessoa usa na conversa direta.
 * Numa conversa direta o que a propria pessoa escreve nao a renomeia, e num grupo o nome de quem escreve nao e o do grupo.
 */
export function chatNameFrom(message: IncomingWhatsAppMessage): string | undefined {
  const fromGroup = message.chatName?.trim();
  if (fromGroup) return fromGroup;
  if (chatKindOf(message.chatId) === "direct" && !message.fromMe) return message.senderName?.trim() || undefined;
  return undefined;
}

export interface WhatsAppSocketEvents {
  onQr(qr: string): void;
  onOpen(): void;
  onClose(close: { loggedOut: boolean; reason?: string }): void;
  onMessages(messages: readonly IncomingWhatsAppMessage[]): void;
  onChatName(chatId: string, name: string): void;
}

/** O que a ponte pode fazer com a conexao aberta: fechar. Ler vem pelos eventos; nao ha como enviar. */
export interface WhatsAppSocketHandle {
  close(): void;
}

export interface WhatsAppSocketFactory {
  /** Abre uma conexao com a sessao guardada (ou sem sessao, que gera um QR). Os eventos chegam em `events`. */
  open(events: WhatsAppSocketEvents): Promise<WhatsAppSocketHandle>;
  /** Apaga a sessao guardada: o proximo `open` pede um QR. */
  clearSession(): Promise<void>;
}

export interface WhatsAppMessageStore {
  saveMessages(messages: readonly IncomingWhatsAppMessage[]): Promise<void>;
  setChatName(chatId: string, name: string): Promise<void>;
  /** Apaga as mensagens anteriores a `before` e as conversas que ficaram sem nenhuma. */
  prune(before: Date): Promise<void>;
}

/** Guarda o que precisa sobreviver a um reinicio: quem tem a vez e se o aviso desta queda ja foi dado. */
export interface BridgeLedger {
  /** Pega ou renova a vez de manter a conexao; `false` se outro processo a tem e ela ainda nao venceu. */
  claim(holder: string, now: Date, ttlMs: number): Promise<boolean>;
  release(holder: string): Promise<void>;
  isAlertOpen(): Promise<boolean>;
  setAlertOpen(open: boolean): Promise<void>;
}

export interface BridgeAlerts {
  /** Avisa o dono. Pode falhar; a ponte tenta de novo mais tarde. */
  raise(reason: "logged_out" | "connection_lost"): Promise<void>;
}

export interface BridgeScheduler {
  now(): Date;
  /** Roda `run` daqui a `ms`; devolve o cancelamento. */
  after(ms: number, run: () => void): () => void;
}

export interface WhatsAppBridgeLogger {
  warn(message: string): void;
}

export interface WhatsAppBridgeOptions {
  factory: WhatsAppSocketFactory;
  messages: WhatsAppMessageStore;
  ledger: BridgeLedger;
  alerts: BridgeAlerts;
  scheduler: BridgeScheduler;
  /** Identifica este processo na vez de manter a conexao. */
  holderId: string;
  logger?: WhatsAppBridgeLogger;
  /** Quanto tempo as mensagens ficam guardadas. Padrao 7 dias. */
  retentionMs?: number;
  /** Quanto tempo uma queda dura antes de virar aviso. Padrao 10 minutos. */
  alertAfterMs?: number;
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;
export const DEFAULT_RETENTION_MS = 7 * 24 * 60 * MINUTE;
export const DEFAULT_ALERT_AFTER_MS = 10 * MINUTE;
/** A espera entre tentativas de reconexao: 3 s, dobrando, ate 5 min (a mesma curva do Hermes diante de um 405). */
const RECONNECT_FIRST_MS = 3 * SECOND;
const RECONNECT_MAX_MS = 5 * MINUTE;
/** A vez de manter a conexao vale 60 s e e renovada a cada 20 s. */
const LEASE_TTL_MS = 60 * SECOND;
const LEASE_RENEW_MS = 20 * SECOND;
const PRUNE_EVERY_MS = 60 * MINUTE;
const ALERT_RETRY_MS = 5 * MINUTE;

export class WhatsAppBridge {
  private readonly retentionMs: number;
  private readonly alertAfterMs: number;
  private status: WhatsAppBridgeStatus = "disconnected";
  private since: Date;
  private reason: WhatsAppBridgeReason | undefined;
  private qr: string | undefined;
  private running = false;
  private holding = false;
  /** Cada soquete aberto tem uma geracao; o evento atrasado de um soquete antigo e ignorado. */
  private generation = 0;
  private handle: WhatsAppSocketHandle | undefined;
  private reconnectAttempts = 0;
  /** Quando a queda atual comecou; `undefined` fora de uma queda. */
  private outageSince: Date | undefined;
  private alertedReason: "logged_out" | "connection_lost" | undefined;
  private readonly timers = new Set<() => void>();
  private writes: Promise<void> = Promise.resolve();
  private reconnectTimer: (() => void) | undefined;
  private alertTimer: (() => void) | undefined;

  constructor(private readonly options: WhatsAppBridgeOptions) {
    this.retentionMs = options.retentionMs ?? DEFAULT_RETENTION_MS;
    this.alertAfterMs = options.alertAfterMs ?? DEFAULT_ALERT_AFTER_MS;
    this.since = options.scheduler.now();
  }

  snapshot(): WhatsAppBridgeSnapshot {
    return {
      status: this.status,
      since: this.since,
      ...(this.reason ? { reason: this.reason } : {}),
      ...(this.status === "awaiting_qr" && this.qr ? { qr: this.qr } : {}),
    };
  }

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    await this.keepLease();
    this.schedulePrune();
    await this.options.messages.prune(this.cutoff()).catch((error: unknown) => this.warn("prune", error));
  }

  async stop(): Promise<void> {
    this.running = false;
    this.generation++;
    for (const cancel of this.timers) cancel();
    this.timers.clear();
    this.reconnectTimer = undefined;
    this.alertTimer = undefined;
    this.closeHandle();
    if (this.holding) {
      this.holding = false;
      await this.options.ledger.release(this.options.holderId).catch((error: unknown) => this.warn("release", error));
    }
  }

  /** Apaga a sessao e abre uma conexao nova, que pede um QR. */
  async restartPairing(): Promise<void> {
    if (!this.running || !this.holding) return;
    this.cancelReconnect();
    this.generation++;
    this.closeHandle();
    await this.options.factory.clearSession();
    this.reconnectAttempts = 0;
    this.qr = undefined;
    this.setState("disconnected", this.reason);
    await this.connect();
  }

  // --- a vez de manter a conexao -------------------------------------------------------------------------------

  /** Pega a vez e a renova de tempos em tempos; sem ela a ponte fica parada, tentando de novo. */
  private async keepLease(): Promise<void> {
    if (!this.running) return;
    const claimed = await this.options.ledger
      .claim(this.options.holderId, this.options.scheduler.now(), LEASE_TTL_MS)
      .catch((error: unknown) => {
        this.warn("lease", error);
        return false;
      });
    if (!this.running) return;
    if (claimed && !this.holding) {
      this.holding = true;
      await this.connect();
    } else if (!claimed && this.holding) {
      this.holding = false;
      this.generation++;
      this.cancelReconnect();
      this.closeHandle();
      this.setState("disconnected", "other_instance");
    } else if (!claimed && this.reason !== "other_instance") {
      this.setState("disconnected", "other_instance");
    }
    this.later(LEASE_RENEW_MS, () => void this.keepLease());
  }

  // --- a conexao -----------------------------------------------------------------------------------------------

  private async connect(): Promise<void> {
    if (!this.running || !this.holding) return;
    const generation = ++this.generation;
    const live = <A extends unknown[]>(run: (...args: A) => void) => (...args: A) => {
      if (generation === this.generation && this.running) run(...args);
    };
    try {
      const handle = await this.options.factory.open({
        onQr: live((qr) => this.onQr(qr)),
        onOpen: live(() => this.onOpen()),
        onClose: live((close) => void this.onClose(close)),
        onMessages: live((messages) => this.save(messages)),
        onChatName: live((chatId, name) => this.enqueue("chat name", () => this.options.messages.setChatName(chatId, name))),
      });
      if (generation !== this.generation) handle.close();
      else this.handle = handle;
    } catch (error) {
      this.warn("open", error);
      if (generation === this.generation) await this.onClose({ loggedOut: false });
    }
  }

  private onQr(qr: string): void {
    this.qr = qr;
    this.setState("awaiting_qr", this.reason);
  }

  private onOpen(): void {
    this.reconnectAttempts = 0;
    this.qr = undefined;
    this.outageSince = undefined;
    this.alertedReason = undefined;
    this.cancelAlert();
    this.setState("connected", undefined);
    void this.options.ledger.setAlertOpen(false).catch((error: unknown) => this.warn("alert state", error));
  }

  private async onClose(close: { loggedOut: boolean }): Promise<void> {
    this.closeHandle();
    this.qr = undefined;
    const wasWaitingForQr = this.status === "awaiting_qr";
    if (close.loggedOut) {
      this.generation++;
      this.setState("disconnected", "logged_out");
      this.outageSince ??= this.options.scheduler.now();
      await this.options.factory.clearSession().catch((error: unknown) => this.warn("clear session", error));
      await this.raiseAlert("logged_out");
      this.reconnectAttempts = 0;
      await this.connect();
      return;
    }
    // O QR que venceu sem ninguem ler nao e uma queda: a ponte so pede outro.
    if (wasWaitingForQr && !this.outageSince) {
      this.setState("disconnected", undefined);
    } else {
      this.outageSince ??= this.options.scheduler.now();
      this.setState("disconnected", this.reason === "logged_out" ? "logged_out" : "connection_lost");
      this.scheduleAlert();
    }
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (!this.running || !this.holding) return;
    this.cancelReconnect();
    const delay = Math.min(RECONNECT_FIRST_MS * 2 ** this.reconnectAttempts, RECONNECT_MAX_MS);
    this.reconnectAttempts++;
    this.reconnectTimer = this.later(delay, () => {
      this.reconnectTimer = undefined;
      void this.connect();
    });
  }

  private cancelReconnect(): void {
    this.reconnectTimer?.();
    this.reconnectTimer = undefined;
  }

  // --- o aviso -------------------------------------------------------------------------------------------------

  private scheduleAlert(): void {
    if (this.alertTimer || !this.outageSince) return;
    const wait = Math.max(0, this.outageSince.getTime() + this.alertAfterMs - this.options.scheduler.now().getTime());
    this.alertTimer = this.later(wait, () => {
      this.alertTimer = undefined;
      void this.raiseAlert("connection_lost");
    });
  }

  private cancelAlert(): void {
    this.alertTimer?.();
    this.alertTimer = undefined;
  }

  /** Avisa o dono uma vez por queda; se nao deu, tenta de novo daqui a pouco enquanto a queda durar. */
  private async raiseAlert(reason: "logged_out" | "connection_lost"): Promise<void> {
    if (!this.running || this.alertedReason === reason || this.alertedReason === "logged_out") return;
    try {
      // Uma API que reiniciou no meio da queda encontra o aviso ja dado no livro e nao o repete.
      const carriedOver = this.alertedReason === undefined && reason === "connection_lost" && (await this.options.ledger.isAlertOpen());
      if (!carriedOver) await this.options.alerts.raise(reason);
      await this.options.ledger.setAlertOpen(true);
      this.alertedReason = reason;
    } catch (error) {
      this.warn("alert", error);
      if (this.outageSince && !this.alertTimer) {
        this.alertTimer = this.later(ALERT_RETRY_MS, () => {
          this.alertTimer = undefined;
          void this.raiseAlert(reason);
        });
      }
    }
  }

  // --- as mensagens --------------------------------------------------------------------------------------------

  private cutoff(): Date {
    return new Date(this.options.scheduler.now().getTime() - this.retentionMs);
  }

  /** As gravacoes vao uma depois da outra: o nome de uma conversa so vale depois de a primeira mensagem dela ser gravada. */
  private enqueue(what: string, write: () => Promise<void>): void {
    this.writes = this.writes.then(write).catch((error: unknown) => this.warn(what, error));
  }

  private save(messages: readonly IncomingWhatsAppMessage[]): void {
    const cutoff = this.cutoff();
    const kept = messages.filter((message) => message.at >= cutoff && message.text.trim() !== "");
    if (kept.length === 0) return;
    this.enqueue("save messages", () => this.options.messages.saveMessages(kept));
  }

  private schedulePrune(): void {
    this.later(PRUNE_EVERY_MS, () => {
      void this.options.messages.prune(this.cutoff()).catch((error: unknown) => this.warn("prune", error));
      this.schedulePrune();
    });
  }

  // --- o resto -------------------------------------------------------------------------------------------------

  private setState(status: WhatsAppBridgeStatus, reason: WhatsAppBridgeReason | undefined): void {
    if (this.status !== status || this.reason !== reason) this.since = this.options.scheduler.now();
    this.status = status;
    this.reason = reason;
  }

  private closeHandle(): void {
    const handle = this.handle;
    this.handle = undefined;
    try {
      handle?.close();
    } catch (error) {
      this.warn("close", error);
    }
  }

  private later(ms: number, run: () => void): () => void {
    const cancel = this.options.scheduler.after(ms, () => {
      this.timers.delete(cancel);
      run();
    });
    this.timers.add(cancel);
    return cancel;
  }

  private warn(what: string, error: unknown): void {
    this.options.logger?.warn(`WhatsApp bridge ${what} failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}
