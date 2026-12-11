import { readFileSync } from "node:fs";
import { EventEmitter } from "node:events";
import { join } from "node:path";
import { describe, expect, test, vi } from "vitest";
import type { WhatsAppAuthStore } from "../../api-core/whatsapp/whatsapp-auth-store";
import type { IncomingWhatsAppMessage, WhatsAppSocketEvents } from "../../api-core/whatsapp/whatsapp-bridge";
import { BaileysSocketFactory } from "./baileys-socket-factory";
import { loadBaileys, type BaileysModule } from "./baileys-module";

/** O soquete da Baileys, conduzido pelo teste: so os eventos e o fim. Nenhuma rede. */
class FakeBaileysSocket {
  readonly ev = new EventEmitter();
  ended = false;
  readonly groupMetadata = vi.fn(async (jid: string) => ({ id: jid, subject: "Familia" }));
  async end() {
    this.ended = true;
  }
}

class MapAuthStore implements WhatsAppAuthStore {
  readonly rows = new Map<string, string>();
  cleared = 0;
  async get(key: string) {
    return this.rows.get(key);
  }
  async write(entries: readonly { key: string; value: string | null }[]) {
    for (const { key, value } of entries) {
      if (value === null) this.rows.delete(key);
      else this.rows.set(key, value);
    }
  }
  async clear() {
    this.cleared++;
    this.rows.clear();
  }
}

async function setup() {
  const real = await loadBaileys();
  const sockets: FakeBaileysSocket[] = [];
  const configs: Record<string, unknown>[] = [];
  const fetchLatest = vi.fn(async () => ({ version: [2, 3000, 1] as [number, number, number], isLatest: true }));
  const baileys = {
    ...real,
    makeWASocket: (config: Record<string, unknown>) => {
      configs.push(config);
      const socket = new FakeBaileysSocket();
      sockets.push(socket);
      return socket;
    },
    fetchLatestBaileysVersion: fetchLatest,
  } as unknown as BaileysModule;
  const auth = new MapAuthStore();
  const warnings: string[] = [];
  const factory = new BaileysSocketFactory(auth, { warn: (m) => warnings.push(m), error: (m) => warnings.push(m) }, async () => baileys);

  const log: string[] = [];
  const messages: IncomingWhatsAppMessage[] = [];
  const events: WhatsAppSocketEvents = {
    onQr: (qr) => log.push(`qr:${qr}`),
    onOpen: () => log.push("open"),
    onClose: (close) => log.push(`close:${close.loggedOut ? "logged_out" : "lost"}:${close.reason ?? ""}`),
    onMessages: (batch) => messages.push(...batch),
    onChatName: (id, name) => log.push(`name:${id}:${name}`),
  };
  return { factory, sockets, configs, auth, log, messages, events, fetchLatest, warnings };
}

const textMessage = (id: string, jid: string, text: string, extra: object = {}) => ({
  key: { remoteJid: jid, id, fromMe: false, ...extra },
  messageTimestamp: 1_796_731_200,
  pushName: "Ana",
  message: { conversation: text },
});

describe("o soquete da Baileys traduzido para a ponte", () => {
  test("abre sem enviar nada, como aparelho que nao aparece online, e sem pedir o historico inteiro", async () => {
    const { factory, configs, events } = await setup();

    await factory.open(events);

    expect(configs[0]).toMatchObject({ markOnlineOnConnect: false, syncFullHistory: false });
    expect(configs[0]?.version).toBeUndefined();
  });

  test("o QR, a abertura e a queda chegam a ponte", async () => {
    const { factory, sockets, log, events } = await setup();
    await factory.open(events);

    sockets[0]?.ev.emit("connection.update", { qr: "qr-1" });
    sockets[0]?.ev.emit("connection.update", { connection: "open" });
    sockets[0]?.ev.emit("connection.update", { connection: "close", lastDisconnect: { error: { output: { statusCode: 408 } } } });
    // Um segundo "close" do mesmo soquete nao conta de novo.
    sockets[0]?.ev.emit("connection.update", { connection: "close", lastDisconnect: { error: { output: { statusCode: 408 } } } });

    expect(log).toEqual(["qr:qr-1", "open", "close:lost:408"]);
  });

  test("o 401 e o desligamento do aparelho", async () => {
    const { factory, sockets, log, events } = await setup();
    await factory.open(events);

    sockets[0]?.ev.emit("connection.update", { connection: "close", lastDisconnect: { error: { output: { statusCode: 401 } } } });

    expect(log).toEqual(["close:logged_out:401"]);
  });

  test("um 405 nao e logout: a proxima conexao busca a versao atual do Web", async () => {
    const { factory, sockets, configs, events, fetchLatest } = await setup();
    await factory.open(events);
    sockets[0]?.ev.emit("connection.update", { connection: "close", lastDisconnect: { error: { output: { statusCode: 405 } } } });

    await factory.open(events);

    expect(fetchLatest).toHaveBeenCalledTimes(1);
    expect(configs[1]?.version).toEqual([2, 3000, 1]);
    await factory.open(events);
    expect(fetchLatest).toHaveBeenCalledTimes(1);
  });

  test("as mensagens de texto chegam traduzidas, e o Status e as reacoes ficam de fora", async () => {
    const { factory, sockets, messages, events } = await setup();
    await factory.open(events);

    sockets[0]?.ev.emit("messages.upsert", {
      type: "notify",
      messages: [
        textMessage("1", "5511999990000@s.whatsapp.net", "oi"),
        textMessage("2", "status@broadcast", "status"),
        { ...textMessage("3", "5511999990000@s.whatsapp.net", ""), message: { reactionMessage: {} } },
      ],
    });

    expect(messages.map((m) => [m.id, m.text])).toEqual([["1", "oi"]]);
  });

  test("o nome do grupo vem de uma consulta de leitura, uma vez por grupo", async () => {
    const { factory, sockets, log, events } = await setup();
    await factory.open(events);
    const grupo = "120363000000000001@g.us";

    sockets[0]?.ev.emit("messages.upsert", { type: "notify", messages: [textMessage("1", grupo, "a"), textMessage("2", grupo, "b")] });
    sockets[0]?.ev.emit("messages.upsert", { type: "notify", messages: [textMessage("3", grupo, "c")] });
    await new Promise((resolve) => setImmediate(resolve));

    expect(sockets[0]?.groupMetadata).toHaveBeenCalledTimes(1);
    expect(log).toEqual([`name:${grupo}:Familia`]);
  });

  test("a sessao pareada e gravada quando a Baileys atualiza as credenciais", async () => {
    const { factory, sockets, auth, events } = await setup();
    await factory.open(events);

    sockets[0]?.ev.emit("creds.update", {});
    await new Promise((resolve) => setImmediate(resolve));

    expect(auth.rows.has("creds")).toBe(true);
  });

  test("close fecha o soquete e silencia o que ainda chegar dele", async () => {
    const { factory, sockets, log, messages, events } = await setup();
    const handle = await factory.open(events);

    handle.close();
    sockets[0]?.ev.emit("connection.update", { connection: "close", lastDisconnect: { error: { output: { statusCode: 428 } } } });
    sockets[0]?.ev.emit("connection.update", { connection: "open" });
    sockets[0]?.ev.emit("messages.upsert", { type: "notify", messages: [textMessage("1", "5511999990000@s.whatsapp.net", "oi")] });

    expect(sockets[0]?.ended).toBe(true);
    expect(log).toEqual([]);
    expect(messages).toEqual([]);
  });

  test("clearSession apaga a sessao guardada", async () => {
    const { factory, auth } = await setup();
    auth.rows.set("creds", "{}");

    await factory.clearSession();

    expect(auth.rows.size).toBe(0);
  });
});

describe("a ponte nunca envia", () => {
  test("o codigo que fala com a Baileys nao chama nenhuma funcao de envio, de leitura marcada ou de presenca", () => {
    const source = ["baileys-socket-factory.ts", "whatsapp-auth-state.ts", "whatsapp-message-text.ts"]
      .map((file) => readFileSync(join(__dirname, file), "utf8"))
      .join("\n")
      // O que e comentario nao e chamada.
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");

    for (const forbidden of ["sendMessage", "relayMessage", "sendPresenceUpdate", "presenceSubscribe", "readMessages", "sendReceipt", "sendReceipts", "chatModify", "updateBlockStatus", "logout"]) {
      expect(source, forbidden).not.toContain(forbidden);
    }
  });
});
