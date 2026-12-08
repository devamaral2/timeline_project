import { beforeEach, describe, expect, test } from "vitest";
import type { WhatsAppMessageStore } from "../whatsapp-bridge";
import type { WhatsAppReader } from "../whatsapp-reader";
import { incoming } from "./whatsapp-test-kit";

const HOUR = 60 * 60 * 1000;
const NOW = new Date("2026-12-08T18:00:00.000Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms);

const ANA = "5511999990000@s.whatsapp.net";
const BRUNO = "5511888880000@s.whatsapp.net";
const FAMILIA = "120363000000000001@g.us";

export type WhatsAppStore = WhatsAppReader & WhatsAppMessageStore;

/**
 * O que toda implementacao da porta `WhatsAppReader` (e da gravacao que a alimenta) tem de cumprir. Roda sobre o falso em
 * memoria, que o agente de WhatsApp usa nos testes dele, e sobre o SQLite de verdade.
 */
export function whatsAppReaderContract(name: string, create: () => Promise<WhatsAppStore> | WhatsAppStore): void {
  describe(`${name}: WhatsAppReader`, () => {
    let store: WhatsAppStore;
    beforeEach(async () => {
      store = await create();
    });

    test("listChats traz as conversas da mais recente para a mais antiga, com tipo, contagem e link", async () => {
      await store.saveMessages([
        incoming({ id: "a1", chatId: ANA, at: ago(5 * HOUR), senderName: "Ana", text: "oi" }),
        incoming({ id: "a2", chatId: ANA, at: ago(4 * HOUR), senderName: "Ana", text: "tudo bem?" }),
        incoming({ id: "f1", chatId: FAMILIA, chatName: "Familia", senderId: BRUNO, senderName: "Bruno", at: ago(1 * HOUR), text: "almoco domingo" }),
      ]);

      const chats = await store.listChats();

      expect(chats.map((chat) => chat.id)).toEqual([FAMILIA, ANA]);
      expect(chats[0]).toEqual({ id: FAMILIA, name: "Familia", kind: "group", lastMessageAt: ago(1 * HOUR), messageCount: 1 });
      expect(chats[1]).toEqual({
        id: ANA,
        name: "Ana",
        kind: "direct",
        lastMessageAt: ago(4 * HOUR),
        messageCount: 2,
        link: "https://wa.me/5511999990000",
      });
    });

    test("a conversa direta tem o nome de quem escreve, e o que a pessoa escreve nao a renomeia; sem nome, vale o numero", async () => {
      await store.saveMessages([
        incoming({ id: "1", chatId: ANA, at: ago(3 * HOUR), senderName: "Ana Paula" }),
        incoming({ id: "2", chatId: ANA, at: ago(2 * HOUR), fromMe: true, senderName: "Rafael" }),
        incoming({ id: "3", chatId: BRUNO, at: ago(1 * HOUR), fromMe: true, senderName: "Rafael" }),
      ]);

      const names = Object.fromEntries((await store.listChats()).map((chat) => [chat.id, chat.name]));

      expect(names).toEqual({ [ANA]: "Ana Paula", [BRUNO]: "5511888880000" });
    });

    test("setChatName muda o nome de uma conversa que ja existe e ignora a que nunca recebeu mensagem", async () => {
      await store.saveMessages([incoming({ id: "1", chatId: FAMILIA, at: ago(1 * HOUR), senderName: "Bruno" })]);

      await store.setChatName(FAMILIA, "Familia Silva");
      await store.setChatName("outra@g.us", "Fantasma");

      expect((await store.listChats()).map((chat) => chat.name)).toEqual(["Familia Silva"]);
    });

    test("since deixa so as conversas com mensagem no periodo e conta so as dele", async () => {
      await store.saveMessages([
        incoming({ id: "1", chatId: ANA, at: ago(30 * HOUR) }),
        incoming({ id: "2", chatId: ANA, at: ago(2 * HOUR) }),
        incoming({ id: "3", chatId: BRUNO, at: ago(40 * HOUR), senderName: "Bruno" }),
      ]);

      const chats = await store.listChats({ since: ago(24 * HOUR) });

      expect(chats.map((chat) => [chat.id, chat.messageCount])).toEqual([[ANA, 1]]);
    });

    test("limit corta a lista e um valor invalido volta ao padrao", async () => {
      await store.saveMessages([
        incoming({ id: "1", chatId: ANA, at: ago(3 * HOUR) }),
        incoming({ id: "2", chatId: BRUNO, at: ago(2 * HOUR), senderName: "Bruno" }),
        incoming({ id: "3", chatId: FAMILIA, at: ago(1 * HOUR), chatName: "Familia" }),
      ]);

      expect(await store.listChats({ limit: 2 })).toHaveLength(2);
      expect(await store.listChats({ limit: 0 })).toHaveLength(3);
      expect(await store.listChats({ limit: Number.NaN })).toHaveLength(3);
    });

    test("readChat devolve as mensagens em ordem cronologica, com quem escreveu e o que foi dito", async () => {
      await store.saveMessages([
        incoming({ id: "2", chatId: FAMILIA, chatName: "Familia", at: ago(2 * HOUR), senderId: BRUNO, senderName: "Bruno", text: "alguem vai?" }),
        incoming({ id: "1", chatId: FAMILIA, at: ago(3 * HOUR), senderId: ANA, senderName: "Ana", text: "almoco domingo" }),
        incoming({ id: "3", chatId: FAMILIA, at: ago(1 * HOUR), fromMe: true, senderId: "eu@s.whatsapp.net", senderName: "Rafael", text: "eu vou" }),
      ]);

      const read = await store.readChat({ chatId: FAMILIA });

      expect(read?.chat).toMatchObject({ id: FAMILIA, name: "Familia", kind: "group", messageCount: 3 });
      expect(read?.chat.link).toBeUndefined();
      expect(read?.messages).toEqual([
        { id: "1", at: ago(3 * HOUR), fromMe: false, sender: "Ana", text: "almoco domingo" },
        { id: "2", at: ago(2 * HOUR), fromMe: false, sender: "Bruno", text: "alguem vai?" },
        { id: "3", at: ago(1 * HOUR), fromMe: true, sender: "Eu", text: "eu vou" },
      ]);
    });

    test("readChat com limit traz as ultimas mensagens e com since, so as do periodo", async () => {
      await store.saveMessages(
        [1, 2, 3, 4, 5].map((n) => incoming({ id: String(n), at: ago((6 - n) * HOUR), text: `m${n}` })),
      );

      const last = await store.readChat({ chatId: ANA, limit: 2 });
      expect(last?.messages.map((m) => m.text)).toEqual(["m4", "m5"]);
      expect(last?.chat.messageCount).toBe(5);

      const recent = await store.readChat({ chatId: ANA, since: ago(3 * HOUR) });
      expect(recent?.messages.map((m) => m.text)).toEqual(["m3", "m4", "m5"]);
      expect(recent?.chat.messageCount).toBe(3);
    });

    test("readChat de uma conversa que a ponte nunca guardou devolve undefined", async () => {
      expect(await store.readChat({ chatId: ANA })).toBeUndefined();
    });

    test("a mesma mensagem recebida duas vezes e guardada uma vez so", async () => {
      const message = incoming({ id: "1", at: ago(1 * HOUR), text: "oi" });
      await store.saveMessages([message]);
      await store.saveMessages([message, { ...message, text: "outro texto" }]);

      const read = await store.readChat({ chatId: ANA });
      expect(read?.messages.map((m) => m.text)).toEqual(["oi"]);
    });

    test("prune apaga as mensagens antigas e as conversas que ficam vazias, e guarda o resto", async () => {
      await store.saveMessages([
        incoming({ id: "1", chatId: ANA, at: ago(10 * HOUR) }),
        incoming({ id: "2", chatId: ANA, at: ago(1 * HOUR), text: "nova" }),
        incoming({ id: "3", chatId: BRUNO, at: ago(11 * HOUR), senderName: "Bruno" }),
      ]);

      await store.prune(ago(5 * HOUR));

      expect((await store.listChats()).map((chat) => chat.id)).toEqual([ANA]);
      expect((await store.readChat({ chatId: ANA }))?.messages.map((m) => m.text)).toEqual(["nova"]);
      expect(await store.readChat({ chatId: BRUNO })).toBeUndefined();
    });
  });
}
