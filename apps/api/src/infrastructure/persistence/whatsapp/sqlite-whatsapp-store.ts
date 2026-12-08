import { c, rowDecoder, sql } from "@repo/sqlite";
import { chatNameFrom, type IncomingWhatsAppMessage, type WhatsAppMessageStore } from "../../../api-core/whatsapp/whatsapp-bridge";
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
} from "../../../api-core/whatsapp/whatsapp-reader";
import type { Db } from "../shared/tx";

const chatRow = rowDecoder({
  id: c.text,
  name: c.text,
  lastMessageAt: c.timestamp,
  messageCount: c.integer,
});

const messageRow = rowDecoder({
  id: c.text,
  sentAt: c.timestamp,
  fromMe: c.boolean,
  senderId: c.text,
  senderName: c.text,
  body: c.text,
});

/** O que aparece como remetente quando a pessoa nao tem nome: o numero do jid. */
const senderLabel = (senderName: string, senderId: string) => senderName || senderId.split("@")[0] || senderId;

/**
 * As conversas do WhatsApp no SQLite: a ponte grava (`WhatsAppMessageStore`) e o agente le (`WhatsAppReader`). So texto,
 * guardado pelo tempo de retencao e apagado por `prune`.
 */
export class SqliteWhatsAppStore implements WhatsAppReader, WhatsAppMessageStore {
  constructor(private readonly db: Db) {}

  async saveMessages(messages: readonly IncomingWhatsAppMessage[]): Promise<void> {
    if (messages.length === 0) return;
    await this.db.transaction(async (tx) => {
      for (const message of messages) {
        await tx.execute(sql`
          INSERT INTO whatsapp_chats (id, name, last_message_at)
          VALUES (${message.chatId}, ${chatNameFrom(message) ?? ""}, ${message.at})
          ON CONFLICT (id) DO UPDATE SET
            name = CASE WHEN excluded.name <> '' THEN excluded.name ELSE whatsapp_chats.name END,
            last_message_at = MAX(whatsapp_chats.last_message_at, excluded.last_message_at)`);
        await tx.execute(sql`
          INSERT INTO whatsapp_messages (chat_id, id, sent_at, from_me, sender_id, sender_name, body)
          VALUES (${message.chatId}, ${message.id}, ${message.at}, ${message.fromMe}, ${message.senderId}, ${message.senderName?.trim() ?? ""}, ${message.text})
          ON CONFLICT DO NOTHING`);
      }
    });
  }

  async setChatName(chatId: string, name: string): Promise<void> {
    const trimmed = name.trim();
    if (!trimmed) return;
    await this.db.execute(sql`UPDATE whatsapp_chats SET name = ${trimmed} WHERE id = ${chatId}`);
  }

  async prune(before: Date): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`DELETE FROM whatsapp_messages WHERE sent_at < ${before}`);
      await tx.execute(sql`DELETE FROM whatsapp_chats WHERE NOT EXISTS (SELECT 1 FROM whatsapp_messages m WHERE m.chat_id = whatsapp_chats.id)`);
    });
  }

  async listChats(input: ListWhatsAppChatsInput = {}): Promise<WhatsAppChat[]> {
    const limit = clampLimit(input.limit, WHATSAPP_LIST_LIMIT);
    const rows = await this.db.all(
      sql`
        SELECT ch.id AS "id", ch.name AS "name", MAX(m.sent_at) AS "lastMessageAt", COUNT(*) AS "messageCount"
        FROM whatsapp_chats ch JOIN whatsapp_messages m ON m.chat_id = ch.id
        WHERE ${rangeOf(input.since)}
        GROUP BY ch.id
        ORDER BY MAX(m.sent_at) DESC, ch.id
        LIMIT ${limit}`,
      chatRow,
    );
    return rows.map(toChat);
  }

  async readChat(input: ReadWhatsAppChatInput): Promise<{ chat: WhatsAppChat; messages: WhatsAppMessage[] } | undefined> {
    const summary = await this.db.get(
      sql`
        SELECT ch.id AS "id", ch.name AS "name", MAX(m.sent_at) AS "lastMessageAt", COUNT(*) AS "messageCount"
        FROM whatsapp_chats ch JOIN whatsapp_messages m ON m.chat_id = ch.id
        WHERE ch.id = ${input.chatId} AND ${rangeOf(input.since)}
        GROUP BY ch.id`,
      chatRow,
    );
    if (!summary) return undefined;
    const limit = clampLimit(input.limit, WHATSAPP_READ_LIMIT);
    const rows = await this.db.all(
      sql`
        SELECT id AS "id", sent_at AS "sentAt", from_me AS "fromMe", sender_id AS "senderId", sender_name AS "senderName", body AS "body"
        FROM (
          SELECT * FROM whatsapp_messages m WHERE m.chat_id = ${input.chatId} AND ${rangeOf(input.since)}
          ORDER BY m.sent_at DESC, m.id DESC LIMIT ${limit}
        )
        ORDER BY sent_at, id`,
      messageRow,
    );
    return {
      chat: toChat(summary),
      messages: rows.map((row) => ({
        id: row.id,
        at: row.sentAt,
        fromMe: row.fromMe,
        sender: row.fromMe ? "Eu" : senderLabel(row.senderName, row.senderId),
        text: row.body,
      })),
    };
  }
}

const rangeOf = (since: Date | undefined) => (since ? sql`m.sent_at >= ${since}` : sql.raw("1 = 1"));

function toChat(row: { id: string; name: string; lastMessageAt: Date; messageCount: number }): WhatsAppChat {
  const link = chatLinkOf(row.id);
  return {
    id: row.id,
    name: row.name || row.id.split("@")[0] || row.id,
    kind: chatKindOf(row.id),
    lastMessageAt: row.lastMessageAt,
    messageCount: row.messageCount,
    ...(link ? { link } : {}),
  };
}
