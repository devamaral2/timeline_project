import type { WhatsAppAuthStore } from "../../api-core/whatsapp/whatsapp-auth-store";
import type { WhatsAppSocketEvents, WhatsAppSocketFactory, WhatsAppSocketHandle } from "../../api-core/whatsapp/whatsapp-bridge";
import type { LogSink } from "../../common/logger";
import { loadBaileys, type BaileysModule } from "./baileys-module";
import { loadWhatsAppAuthState } from "./whatsapp-auth-state";
import { toIncomingMessage, type RawWhatsAppMessage } from "./whatsapp-message-text";

/** O WhatsApp recusou a versao do Web que a Baileys anuncia (nao e logout): na proxima conexao ela busca a versao atual. */
const WEB_VERSION_REJECTED = 405;

/** A Baileys escreve muito (e cada linha pode trazer numero e texto); a ponte registra so o que ela mesma decide. */
const silentLogger = (() => {
  const logger = {
    level: "silent",
    child: () => logger,
    trace: () => undefined,
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
  };
  return logger;
})();

/**
 * O soquete real da Baileys, so de leitura (ADR 0038). E o unico arquivo que importa a Baileys para abrir uma conexao, e
 * nenhum teste o abre: ele so traduz os eventos dela para `WhatsAppSocketEvents`. A ponte nunca envia:
 * - o `WhatsAppSocketHandle` so sabe fechar, e este arquivo nao chama nenhuma funcao de envio da Baileys (um teste confere);
 * - `markOnlineOnConnect: false` deixa o celular da pessoa receber as notificacoes como sempre;
 * - nenhuma mensagem e marcada como lida.
 */
export class BaileysSocketFactory implements WhatsAppSocketFactory {
  private refreshVersion = false;

  constructor(
    private readonly auth: WhatsAppAuthStore,
    private readonly logger: LogSink,
    private readonly load: () => Promise<BaileysModule> = loadBaileys,
  ) {}

  async clearSession(): Promise<void> {
    await this.auth.clear();
  }

  async open(events: WhatsAppSocketEvents): Promise<WhatsAppSocketHandle> {
    const baileys = await this.load();
    const { state, saveCreds } = await loadWhatsAppAuthState(this.auth, baileys);
    const version = this.refreshVersion ? (await baileys.fetchLatestBaileysVersion().catch(() => undefined))?.version : undefined;
    this.refreshVersion = false;

    const socket = baileys.makeWASocket({
      auth: { creds: state.creds, keys: baileys.makeCacheableSignalKeyStore(state.keys, silentLogger) },
      ...(version ? { version } : {}),
      browser: baileys.Browsers.appropriate("Braid"),
      logger: silentLogger,
      markOnlineOnConnect: false,
      syncFullHistory: false,
      generateHighQualityLinkPreview: false,
      getMessage: async () => undefined,
    });

    let finished = false;
    const finish = () => {
      if (finished) return false;
      finished = true;
      return true;
    };
    const guarded = <A extends unknown[]>(run: (...args: A) => void) => (...args: A) => {
      if (!finished) run(...args);
    };

    socket.ev.on("creds.update", () => {
      void saveCreds().catch((error: unknown) => this.logger.warn(`WhatsApp bridge could not save the session: ${message(error)}`));
    });

    socket.ev.on("connection.update", (update) => {
      if (update.qr) guarded(events.onQr)(update.qr);
      if (update.connection === "open") guarded(events.onOpen)();
      if (update.connection === "close" && finish()) {
        const statusCode = (update.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
        if (statusCode === WEB_VERSION_REJECTED) this.refreshVersion = true;
        events.onClose({ loggedOut: statusCode === baileys.DisconnectReason.loggedOut, reason: statusCode === undefined ? undefined : String(statusCode) });
      }
    });

    const learnedGroups = new Set<string>();
    const deliver = (raws: readonly RawWhatsAppMessage[]) => {
      const messages = raws.flatMap((raw) => toIncomingMessage(raw) ?? []);
      if (messages.length === 0) return;
      events.onMessages(messages);
      // O nome de um grupo so vem numa consulta de leitura; uma vez por grupo e por conexao.
      for (const chatId of new Set(messages.map((m) => m.chatId))) {
        if (!chatId.endsWith("@g.us") || learnedGroups.has(chatId)) continue;
        learnedGroups.add(chatId);
        socket
          .groupMetadata(chatId)
          .then((group) => guarded(events.onChatName)(chatId, group.subject))
          .catch(() => learnedGroups.delete(chatId));
      }
    };

    const named = (id: string | null | undefined, name: string | null | undefined) => {
      if (id && name) events.onChatName(id, name);
    };

    socket.ev.on("messages.upsert", guarded(({ messages }) => deliver(messages)));
    socket.ev.on(
      "messaging-history.set",
      guarded(({ messages, chats }) => {
        deliver(messages);
        for (const chat of chats) named(chat.id, chat.name);
      }),
    );
    socket.ev.on("chats.update", guarded((chats) => chats.forEach((chat) => { named(chat.id, chat.name); })));
    socket.ev.on("groups.upsert", guarded((groups) => groups.forEach((group) => { named(group.id, group.subject); })));
    socket.ev.on("groups.update", guarded((groups) => groups.forEach((group) => { named(group.id, group.subject); })));

    return {
      close: () => {
        finished = true;
        void socket.end(undefined).catch(() => undefined);
      },
    };
  }
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
