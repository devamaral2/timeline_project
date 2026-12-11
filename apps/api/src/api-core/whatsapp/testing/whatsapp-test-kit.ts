import {
  chatNameFrom,
  type BridgeAlerts,
  type BridgeLedger,
  type BridgeScheduler,
  type IncomingWhatsAppMessage,
  type WhatsAppMessageStore,
  type WhatsAppSocketEvents,
  type WhatsAppSocketFactory,
  type WhatsAppSocketHandle,
} from "../whatsapp-bridge";
import {
  chatKindOf,
  chatLinkOf,
  clampLimit,
  WHATSAPP_LIST_LIMIT,
  WHATSAPP_READ_LIMIT,
  type ListWhatsAppChatsInput,
  type ReadWhatsAppChatInput,
  type WhatsAppChat,
  type WhatsAppMessage,
  type WhatsAppReader,
} from "../whatsapp-reader";

/** O relogio e os temporizadores da ponte, na mao do teste: `advance` anda no tempo e dispara o que venceu. */
export class ManualScheduler implements BridgeScheduler {
  private current = 0;
  private nextId = 1;
  private readonly pending = new Map<number, { at: number; run: () => void }>();

  constructor(private readonly start = new Date("2026-12-08T12:00:00.000Z")) {}

  now(): Date {
    return new Date(this.start.getTime() + this.current);
  }

  after(ms: number, run: () => void): () => void {
    const id = this.nextId++;
    this.pending.set(id, { at: this.current + ms, run });
    return () => void this.pending.delete(id);
  }

  /** Anda `ms` no tempo; o que vence no caminho roda na ordem e o que isso agenda tambem, se couber. */
  async advance(ms: number): Promise<void> {
    const target = this.current + ms;
    for (;;) {
      const due = [...this.pending.entries()].filter(([, timer]) => timer.at <= target).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!due) break;
      this.pending.delete(due[0]);
      this.current = Math.max(this.current, due[1].at);
      due[1].run();
      await flush();
    }
    this.current = target;
  }

  pendingCount(): number {
    return this.pending.size;
  }
}

/** Deixa as promessas ja resolvidas rodarem. */
export async function flush(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

/** O soquete que o teste conduz: o teste emite o QR, a abertura, a queda e as mensagens. Nada de rede. */
export class FakeSocket implements WhatsAppSocketHandle {
  closed = false;
  constructor(readonly events: WhatsAppSocketEvents) {}

  close(): void {
    this.closed = true;
  }
}

export class FakeSocketFactory implements WhatsAppSocketFactory {
  readonly sockets: FakeSocket[] = [];
  sessionsCleared = 0;
  /** Se ha sessao pareada: `open` a deixa de pe, `clearSession` a apaga. */
  paired = false;
  failNextOpen = false;

  get current(): FakeSocket {
    const socket = this.sockets.at(-1);
    if (!socket) throw new Error("no socket opened");
    return socket;
  }

  async open(events: WhatsAppSocketEvents): Promise<WhatsAppSocketHandle> {
    if (this.failNextOpen) {
      this.failNextOpen = false;
      throw new Error("cannot open");
    }
    const socket = new FakeSocket(events);
    this.sockets.push(socket);
    return socket;
  }

  async clearSession(): Promise<void> {
    this.sessionsCleared++;
    this.paired = false;
  }
}

export class InMemoryLedger implements BridgeLedger {
  holder: string | undefined;
  expiresAt = 0;
  alertOpen = false;

  async claim(holder: string, now: Date, ttlMs: number): Promise<boolean> {
    if (this.holder !== undefined && this.holder !== holder && this.expiresAt > now.getTime()) return false;
    this.holder = holder;
    this.expiresAt = now.getTime() + ttlMs;
    return true;
  }

  async release(holder: string): Promise<void> {
    if (this.holder === holder) this.holder = undefined;
  }

  async isAlertOpen(): Promise<boolean> {
    return this.alertOpen;
  }

  async setAlertOpen(open: boolean): Promise<void> {
    this.alertOpen = open;
  }
}

export class RecordingAlerts implements BridgeAlerts {
  readonly raised: { reason: "logged_out" | "connection_lost" }[] = [];
  fail = false;

  async raise(reason: "logged_out" | "connection_lost"): Promise<void> {
    if (this.fail) throw new Error("cannot raise");
    this.raised.push({ reason });
  }
}

/**
 * A porta de leitura e a de gravacao das mensagens em memoria, com o mesmo comportamento do SQLite: serve de falso
 * para quem testa o que le as conversas (o agente de WhatsApp) e para a propria ponte.
 */
export class InMemoryWhatsAppStore implements WhatsAppReader, WhatsAppMessageStore {
  private readonly chats = new Map<string, { name: string }>();
  private readonly messages: (IncomingWhatsAppMessage & { id: string })[] = [];
  prunedBefore: Date[] = [];
  /** Quantas vezes o agente listou as conversas e leu uma delas: o teste confere que a ponte nem foi consultada. */
  lists = 0;
  reads = 0;

  /** Esquece tudo o que foi guardado e zera os contadores (um teste novo, a mesma instancia injetada na API). */
  reset(): void {
    this.chats.clear();
    this.messages.length = 0;
    this.prunedBefore = [];
    this.lists = 0;
    this.reads = 0;
  }

  async saveMessages(batch: readonly IncomingWhatsAppMessage[]): Promise<void> {
    for (const message of batch) {
      if (this.messages.some((m) => m.chatId === message.chatId && m.id === message.id)) continue;
      this.messages.push(message);
      const known = this.chats.get(message.chatId);
      this.chats.set(message.chatId, { name: chatNameFrom(message) ?? known?.name ?? "" });
    }
  }

  async setChatName(chatId: string, name: string): Promise<void> {
    if (this.chats.has(chatId) && name.trim()) this.chats.set(chatId, { name: name.trim() });
  }

  async prune(before: Date): Promise<void> {
    this.prunedBefore.push(before);
    for (let i = this.messages.length - 1; i >= 0; i--) if ((this.messages[i]?.at ?? before) < before) this.messages.splice(i, 1);
    for (const id of [...this.chats.keys()]) if (!this.messages.some((m) => m.chatId === id)) this.chats.delete(id);
  }

  count(): number {
    return this.messages.length;
  }

  async listChats(input: ListWhatsAppChatsInput = {}): Promise<WhatsAppChat[]> {
    this.lists++;
    const limit = clampLimit(input.limit, WHATSAPP_LIST_LIMIT);
    const result: WhatsAppChat[] = [];
    for (const id of this.chats.keys()) {
      const chat = this.chatOf(id, input.since);
      if (chat) result.push(chat);
    }
    return result.sort((a, b) => b.lastMessageAt.getTime() - a.lastMessageAt.getTime()).slice(0, limit);
  }

  async readChat(input: ReadWhatsAppChatInput): Promise<{ chat: WhatsAppChat; messages: WhatsAppMessage[] } | undefined> {
    this.reads++;
    const chat = this.chatOf(input.chatId, input.since);
    if (!chat) return undefined;
    const limit = clampLimit(input.limit, WHATSAPP_READ_LIMIT);
    const messages = this.messages
      .filter((m) => m.chatId === input.chatId && (!input.since || m.at >= input.since))
      .sort((a, b) => a.at.getTime() - b.at.getTime())
      .slice(-limit)
      .map((m) => ({ id: m.id, at: m.at, fromMe: m.fromMe, sender: m.fromMe ? "Eu" : m.senderName || m.senderId, text: m.text }));
    return { chat, messages };
  }

  private chatOf(id: string, since?: Date): WhatsAppChat | undefined {
    const known = this.chats.get(id);
    if (!known) return undefined;
    const inRange = this.messages.filter((m) => m.chatId === id && (!since || m.at >= since));
    if (inRange.length === 0) return undefined;
    const last = inRange.reduce((a, b) => (a.at >= b.at ? a : b));
    const link = chatLinkOf(id);
    return {
      id,
      name: known.name || (id.split("@")[0] ?? id),
      kind: chatKindOf(id),
      lastMessageAt: last.at,
      messageCount: inRange.length,
      ...(link ? { link } : {}),
    };
  }
}

export function incoming(overrides: Partial<IncomingWhatsAppMessage> & { id: string; at: Date }): IncomingWhatsAppMessage {
  return {
    chatId: "5511999990000@s.whatsapp.net",
    fromMe: false,
    senderId: "5511999990000@s.whatsapp.net",
    senderName: "Ana",
    text: "oi",
    ...overrides,
  };
}
