import type { IncomingWhatsAppMessage } from "../../api-core/whatsapp/whatsapp-bridge";

/** O que a ponte usa de uma `WAMessage` da Baileys (que e atribuivel a este tipo). Texto e marcas; nenhum binario. */
export interface RawWhatsAppMessage {
  key: { remoteJid?: string | null; id?: string | null; fromMe?: boolean | null; participant?: string | null };
  messageTimestamp?: number | string | { toNumber(): number } | null;
  pushName?: string | null;
  message?: RawMessageContent | null;
}

interface RawMessageContent {
  conversation?: string | null;
  extendedTextMessage?: { text?: string | null } | null;
  imageMessage?: { caption?: string | null } | null;
  videoMessage?: { caption?: string | null } | null;
  audioMessage?: object | null;
  documentMessage?: { caption?: string | null; fileName?: string | null } | null;
  stickerMessage?: object | null;
  locationMessage?: object | null;
  liveLocationMessage?: object | null;
  contactMessage?: object | null;
  contactsArrayMessage?: object | null;
  ephemeralMessage?: { message?: RawMessageContent | null } | null;
  viewOnceMessage?: { message?: RawMessageContent | null } | null;
  viewOnceMessageV2?: { message?: RawMessageContent | null } | null;
  documentWithCaptionMessage?: { message?: RawMessageContent | null } | null;
  editedMessage?: { message?: RawMessageContent | null } | null;
  // Presentes na Baileys e ignorados de proposito: nao sao conversa.
  reactionMessage?: object | null;
  protocolMessage?: object | null;
  senderKeyDistributionMessage?: object | null;
}

const WRAPPERS = ["ephemeralMessage", "viewOnceMessage", "viewOnceMessageV2", "documentWithCaptionMessage", "editedMessage"] as const;

function unwrap(content: RawMessageContent | null | undefined): RawMessageContent | undefined {
  let current = content ?? undefined;
  for (let depth = 0; current && depth < 5; depth++) {
    const next = WRAPPERS.map((wrapper) => current?.[wrapper]?.message).find(Boolean);
    if (!next) return current;
    current = next;
  }
  return current;
}

const mark = (label: string, detail?: string | null) => {
  const text = detail?.trim();
  return text ? `[${label}] ${text}` : `[${label}]`;
};

/** O texto da mensagem, ou uma marca como `[imagem]` para a midia; `undefined` quando nao e conversa (reacao, protocolo). */
function textOf(content: RawMessageContent | undefined): string | undefined {
  if (!content) return undefined;
  const plain = content.conversation ?? content.extendedTextMessage?.text;
  if (plain) return plain.trim() || undefined;
  if (content.imageMessage) return mark("imagem", content.imageMessage.caption);
  if (content.videoMessage) return mark("video", content.videoMessage.caption);
  if (content.audioMessage) return mark("audio");
  if (content.documentMessage) return mark("documento", content.documentMessage.caption || content.documentMessage.fileName);
  if (content.stickerMessage) return mark("figurinha");
  if (content.locationMessage || content.liveLocationMessage) return mark("localizacao");
  if (content.contactMessage || content.contactsArrayMessage) return mark("contato");
  return undefined;
}

function secondsOf(value: RawWhatsAppMessage["messageTimestamp"]): number | undefined {
  const seconds = typeof value === "object" && value !== null ? value.toNumber() : Number(value);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
}

/** Conversas que nao sao conversa: o Status, as listas de transmissao e os canais. */
const IGNORED_CHAT = /@(broadcast|newsletter)$/;

/** A mensagem da Baileys como a ponte a guarda, ou `undefined` quando nao ha o que guardar. */
export function toIncomingMessage(raw: RawWhatsAppMessage): IncomingWhatsAppMessage | undefined {
  const chatId = raw.key.remoteJid;
  const id = raw.key.id;
  if (!chatId || !id || IGNORED_CHAT.test(chatId)) return undefined;
  const text = textOf(unwrap(raw.message));
  const seconds = secondsOf(raw.messageTimestamp);
  if (!text || seconds === undefined) return undefined;
  const fromMe = raw.key.fromMe === true;
  const senderId = fromMe ? "me" : raw.key.participant || chatId;
  const senderName = fromMe ? undefined : raw.pushName?.trim() || undefined;
  return {
    chatId,
    id,
    at: new Date(seconds * 1000),
    fromMe,
    senderId,
    ...(senderName ? { senderName } : {}),
    text,
  };
}
