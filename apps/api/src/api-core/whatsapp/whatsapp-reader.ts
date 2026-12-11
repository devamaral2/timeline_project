/**
 * A leitura das conversas do WhatsApp que a ponte guardou (ADR 0038). E a porta de quem so le: o agente de WhatsApp
 * (ferramentas `list_whatsapp_chats` e `read_whatsapp_chat`) fala com ela e nunca com a Baileys. A porta nao tem
 * nenhuma operacao de escrita nem de envio.
 */

export type WhatsAppChatKind = "direct" | "group";

export interface WhatsAppChat {
  /** O identificador da conversa no WhatsApp (`<numero>@s.whatsapp.net` ou `<id>@g.us`). */
  id: string;
  /** O nome do grupo ou do contato; sem ele, o numero. */
  name: string;
  kind: WhatsAppChatKind;
  /** A hora da ultima mensagem guardada. */
  lastMessageAt: Date;
  /** Quantas mensagens guardadas a conversa tem no periodo pedido. */
  messageCount: number;
  /** `https://wa.me/<numero>` para abrir a conversa. So existe na conversa com uma pessoa de numero conhecido. */
  link?: string;
}

export interface WhatsAppMessage {
  id: string;
  at: Date;
  /** Escrita pela propria pessoa (no celular dela). */
  fromMe: boolean;
  /** Quem escreveu: o nome que a pessoa usa, ou o numero. */
  sender: string;
  /** O texto; midia sem legenda vira uma marca como `[imagem]`. */
  text: string;
}

export interface ListWhatsAppChatsInput {
  /** So as conversas com mensagem a partir deste instante; o `messageCount` conta so as mensagens dele em diante. */
  since?: Date;
  /** Padrao 100, teto 200. */
  limit?: number;
}

export interface ReadWhatsAppChatInput {
  chatId: string;
  since?: Date;
  /** As ultimas `limit` mensagens: padrao 200, teto 500. */
  limit?: number;
}

export const WHATSAPP_LIST_LIMIT = { default: 100, max: 200 } as const;
export const WHATSAPP_READ_LIMIT = { default: 200, max: 500 } as const;

export interface WhatsAppReader {
  /** As conversas, da mais recente para a mais antiga. */
  listChats(input?: ListWhatsAppChatsInput): Promise<WhatsAppChat[]>;
  /** A conversa e as mensagens dela em ordem cronologica; `undefined` quando a ponte nunca guardou nada dela. */
  readChat(input: ReadWhatsAppChatInput): Promise<{ chat: WhatsAppChat; messages: WhatsAppMessage[] } | undefined>;
}

export function clampLimit(value: number | undefined, limits: { default: number; max: number }): number {
  if (value === undefined || !Number.isFinite(value) || value < 1) return limits.default;
  return Math.min(Math.floor(value), limits.max);
}

export function chatKindOf(chatId: string): WhatsAppChatKind {
  return chatId.endsWith("@g.us") ? "group" : "direct";
}

/** O numero de uma conversa direta (`5511999999999@s.whatsapp.net`); o jid `@lid` nao e um numero. */
export function phoneNumberOf(chatId: string): string | undefined {
  const match = /^(\d{6,20})(?::\d+)?@s\.whatsapp\.net$/.exec(chatId);
  return match?.[1];
}

/** O link para abrir a conversa, quando ele existe. */
export function chatLinkOf(chatId: string): string | undefined {
  const number = phoneNumberOf(chatId);
  return number ? `https://wa.me/${number}` : undefined;
}
