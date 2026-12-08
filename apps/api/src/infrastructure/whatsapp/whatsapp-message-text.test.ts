import { describe, expect, test } from "vitest";
import { toIncomingMessage, type RawWhatsAppMessage } from "./whatsapp-message-text";

const AT = 1_796_731_200; // 2026-12-08T12:00:00Z
const ANA = "5511999990000@s.whatsapp.net";
const GROUP = "120363000000000001@g.us";

const direct = (message: RawWhatsAppMessage["message"], extra: Partial<RawWhatsAppMessage> = {}): RawWhatsAppMessage => ({
  key: { remoteJid: ANA, id: "M1", fromMe: false },
  messageTimestamp: AT,
  pushName: "Ana",
  message,
  ...extra,
});

describe("mensagem da Baileys para o texto que a ponte guarda", () => {
  test("texto simples e texto com resposta ou link", () => {
    expect(toIncomingMessage(direct({ conversation: "bom dia" }))).toEqual({
      chatId: ANA,
      id: "M1",
      at: new Date(AT * 1000),
      fromMe: false,
      senderId: ANA,
      senderName: "Ana",
      text: "bom dia",
    });
    expect(toIncomingMessage(direct({ extendedTextMessage: { text: "olha isso https://exemplo.com" } }))?.text).toBe("olha isso https://exemplo.com");
  });

  test("midia vira uma marca, com a legenda quando existe, e nenhum binario e guardado", () => {
    expect(toIncomingMessage(direct({ imageMessage: { caption: "o boleto" } }))?.text).toBe("[imagem] o boleto");
    expect(toIncomingMessage(direct({ imageMessage: {} }))?.text).toBe("[imagem]");
    expect(toIncomingMessage(direct({ videoMessage: {} }))?.text).toBe("[video]");
    expect(toIncomingMessage(direct({ audioMessage: {} }))?.text).toBe("[audio]");
    expect(toIncomingMessage(direct({ documentMessage: { fileName: "contrato.pdf" } }))?.text).toBe("[documento] contrato.pdf");
    expect(toIncomingMessage(direct({ stickerMessage: {} }))?.text).toBe("[figurinha]");
    expect(toIncomingMessage(direct({ locationMessage: {} }))?.text).toBe("[localizacao]");
    expect(toIncomingMessage(direct({ contactMessage: {} }))?.text).toBe("[contato]");
  });

  test("mensagem temporaria e de visualizacao unica sao abertas ate o texto", () => {
    expect(toIncomingMessage(direct({ ephemeralMessage: { message: { conversation: "some em 24h" } } }))?.text).toBe("some em 24h");
    expect(toIncomingMessage(direct({ viewOnceMessage: { message: { imageMessage: { caption: "so uma vez" } } } }))?.text).toBe("[imagem] so uma vez");
  });

  test("no grupo quem escreve e o participante, e o nome do remetente nao e o do grupo", () => {
    const raw: RawWhatsAppMessage = {
      key: { remoteJid: GROUP, id: "G1", fromMe: false, participant: "5511888880000@s.whatsapp.net" },
      messageTimestamp: AT,
      pushName: "Bruno",
      message: { conversation: "alguem vai?" },
    };

    expect(toIncomingMessage(raw)).toMatchObject({ chatId: GROUP, senderId: "5511888880000@s.whatsapp.net", senderName: "Bruno" });
    expect(toIncomingMessage(raw)?.chatName).toBeUndefined();
  });

  test("o que a propria pessoa escreve no celular entra como fromMe, sem pushName de outra pessoa", () => {
    const mine = toIncomingMessage(direct({ conversation: "ja vou" }, { key: { remoteJid: ANA, id: "M2", fromMe: true }, pushName: "Rafael" }));

    expect(mine).toMatchObject({ fromMe: true, text: "ja vou" });
    expect(mine?.senderName).toBeUndefined();
  });

  test("o horario pode vir como numero, texto ou Long", () => {
    expect(toIncomingMessage(direct({ conversation: "a" }, { messageTimestamp: String(AT) }))?.at).toEqual(new Date(AT * 1000));
    expect(toIncomingMessage(direct({ conversation: "a" }, { messageTimestamp: { toNumber: () => AT } }))?.at).toEqual(new Date(AT * 1000));
  });

  test.each([
    ["reacao", { reactionMessage: { text: "👍" } }],
    ["protocolo (apagar, editar, sincronizar)", { protocolMessage: {} }],
    ["so a chave do Signal", { senderKeyDistributionMessage: {} }],
    ["mensagem sem conteudo", undefined],
    ["texto vazio", { conversation: "   " }],
  ])("ignora %s", (_name, message) => {
    expect(toIncomingMessage(direct(message as RawWhatsAppMessage["message"]))).toBeUndefined();
  });

  test.each(["status@broadcast", "123@broadcast", "120363@newsletter"])("ignora a conversa %s", (jid) => {
    expect(toIncomingMessage(direct({ conversation: "x" }, { key: { remoteJid: jid, id: "S1", fromMe: false } }))).toBeUndefined();
  });

  test("sem id ou sem conversa nao ha o que guardar", () => {
    expect(toIncomingMessage(direct({ conversation: "x" }, { key: { remoteJid: ANA, id: null, fromMe: false } }))).toBeUndefined();
    expect(toIncomingMessage(direct({ conversation: "x" }, { key: { remoteJid: null, id: "M", fromMe: false } }))).toBeUndefined();
  });
});
