import { describe, expect, test } from "vitest";
import { WhatsAppBridge, type WhatsAppBridgeOptions } from "./whatsapp-bridge";
import {
  FakeSocketFactory,
  flush,
  incoming,
  InMemoryLedger,
  InMemoryWhatsAppStore,
  ManualScheduler,
  RecordingAlerts,
} from "./testing/whatsapp-test-kit";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const DAY = 24 * 60 * MINUTE;

function setup(overrides: Partial<WhatsAppBridgeOptions> = {}) {
  const scheduler = new ManualScheduler();
  const factory = new FakeSocketFactory();
  const store = new InMemoryWhatsAppStore();
  const ledger = new InMemoryLedger();
  const alerts = new RecordingAlerts();
  const bridge = new WhatsAppBridge({
    factory,
    messages: store,
    ledger,
    alerts,
    scheduler,
    holderId: "api-1",
    ...overrides,
  });
  return { bridge, factory, store, ledger, alerts, scheduler };
}

describe("estado da ponte", () => {
  test("sem sessao pareada pede o QR e, pareada, fica conectada", async () => {
    const { bridge, factory } = setup();
    await bridge.start();

    expect(bridge.snapshot().status).toBe("disconnected");

    factory.current.events.onQr("qr-1");
    expect(bridge.snapshot()).toMatchObject({ status: "awaiting_qr", qr: "qr-1" });

    factory.current.events.onQr("qr-2");
    expect(bridge.snapshot().qr).toBe("qr-2");

    factory.current.events.onOpen();
    expect(bridge.snapshot()).toMatchObject({ status: "connected" });
    expect(bridge.snapshot().qr).toBeUndefined();
  });

  test("a queda de rede reconecta sozinha, esperando mais a cada tentativa, e nao avisa o dono", async () => {
    const { bridge, factory, alerts, scheduler } = setup();
    await bridge.start();
    factory.current.events.onOpen();

    factory.current.events.onClose({ loggedOut: false });
    expect(bridge.snapshot()).toMatchObject({ status: "disconnected", reason: "connection_lost" });
    expect(factory.sockets).toHaveLength(1);

    await scheduler.advance(2 * SECOND);
    expect(factory.sockets).toHaveLength(1);
    await scheduler.advance(1 * SECOND);
    expect(factory.sockets).toHaveLength(2);

    // A segunda queda seguida espera o dobro.
    factory.current.events.onClose({ loggedOut: false });
    await scheduler.advance(5 * SECOND);
    expect(factory.sockets).toHaveLength(2);
    await scheduler.advance(1 * SECOND);
    expect(factory.sockets).toHaveLength(3);

    factory.current.events.onOpen();
    expect(bridge.snapshot().status).toBe("connected");
    expect(alerts.raised).toEqual([]);
  });

  test("a espera entre tentativas para em 5 minutos", async () => {
    const { bridge, factory, scheduler } = setup({ alertAfterMs: DAY });
    await bridge.start();
    for (let i = 0; i < 12; i++) {
      factory.current.events.onClose({ loggedOut: false });
      await scheduler.advance(5 * MINUTE);
    }
    const before = factory.sockets.length;
    factory.current.events.onClose({ loggedOut: false });
    await scheduler.advance(5 * MINUTE - 1);
    expect(factory.sockets).toHaveLength(before);
    await scheduler.advance(1);
    expect(factory.sockets).toHaveLength(before + 1);
  });

  test("a queda que passa de 10 minutos avisa o dono uma vez so, e a volta rearma o aviso", async () => {
    const { bridge, factory, alerts, scheduler, ledger } = setup();
    await bridge.start();
    factory.current.events.onOpen();

    factory.current.events.onClose({ loggedOut: false });
    await scheduler.advance(9 * MINUTE);
    expect(alerts.raised).toEqual([]);
    await scheduler.advance(2 * MINUTE);
    expect(alerts.raised).toEqual([{ reason: "connection_lost" }]);
    expect(ledger.alertOpen).toBe(true);

    // Tentativas que falham no meio da queda nao repetem o aviso.
    factory.current.events.onClose({ loggedOut: false });
    await scheduler.advance(30 * MINUTE);
    expect(alerts.raised).toHaveLength(1);

    factory.current.events.onOpen();
    expect(ledger.alertOpen).toBe(false);

    factory.current.events.onClose({ loggedOut: false });
    await scheduler.advance(11 * MINUTE);
    expect(alerts.raised).toHaveLength(2);
  });

  test("uma queda que volta antes dos 10 minutos nao avisa", async () => {
    const { bridge, factory, alerts, scheduler } = setup();
    await bridge.start();
    factory.current.events.onOpen();
    factory.current.events.onClose({ loggedOut: false });
    await scheduler.advance(4 * MINUTE);
    factory.current.events.onOpen();
    await scheduler.advance(20 * MINUTE);
    expect(alerts.raised).toEqual([]);
  });

  test("o aviso que nao pode ser criado e tentado de novo na proxima volta do relogio", async () => {
    const { bridge, factory, alerts, scheduler } = setup();
    await bridge.start();
    factory.current.events.onOpen();
    alerts.fail = true;
    factory.current.events.onClose({ loggedOut: false });
    await scheduler.advance(11 * MINUTE);
    expect(alerts.raised).toEqual([]);

    alerts.fail = false;
    await scheduler.advance(5 * MINUTE);
    expect(alerts.raised).toEqual([{ reason: "connection_lost" }]);
  });

  test("o desligamento pelo celular apaga a sessao, avisa na hora e abre outra conexao para parear de novo", async () => {
    const { bridge, factory, alerts } = setup();
    factory.paired = true;
    await bridge.start();
    factory.current.events.onOpen();

    factory.current.events.onClose({ loggedOut: true });
    await flush();

    expect(factory.sessionsCleared).toBe(1);
    expect(alerts.raised).toEqual([{ reason: "logged_out" }]);
    expect(factory.sockets).toHaveLength(2);
    expect(bridge.snapshot()).toMatchObject({ status: "disconnected", reason: "logged_out" });

    factory.current.events.onQr("novo");
    expect(bridge.snapshot()).toMatchObject({ status: "awaiting_qr", qr: "novo", reason: "logged_out" });

    factory.current.events.onOpen();
    expect(bridge.snapshot()).toMatchObject({ status: "connected" });
    expect(bridge.snapshot().reason).toBeUndefined();
    expect(alerts.raised).toHaveLength(1);
  });

  test("parear pela primeira vez nao avisa ninguem", async () => {
    const { bridge, factory, alerts, scheduler } = setup();
    await bridge.start();
    factory.current.events.onQr("qr");
    // O QR vence sem ninguem ler: a ponte pede outro, sem tratar isso como queda.
    factory.current.events.onClose({ loggedOut: false });
    await scheduler.advance(DAY);
    expect(alerts.raised).toEqual([]);
    expect(factory.sockets.length).toBeGreaterThan(1);
  });

  test("restartPairing apaga a sessao e pede um QR novo", async () => {
    const { bridge, factory } = setup();
    factory.paired = true;
    await bridge.start();
    factory.current.events.onOpen();
    const first = factory.current;

    await bridge.restartPairing();

    expect(first.closed).toBe(true);
    expect(factory.sessionsCleared).toBe(1);
    expect(factory.sockets).toHaveLength(2);
    factory.current.events.onQr("qr");
    expect(bridge.snapshot().status).toBe("awaiting_qr");
  });

  test("um soquete que nao abre cai no mesmo caminho da queda de rede", async () => {
    const { bridge, factory, scheduler } = setup();
    factory.failNextOpen = true;
    await bridge.start();
    expect(bridge.snapshot()).toMatchObject({ status: "disconnected", reason: "connection_lost" });

    await scheduler.advance(3 * SECOND);
    expect(factory.sockets).toHaveLength(1);
  });

  test("o evento atrasado de um soquete antigo nao mexe no estado", async () => {
    const { bridge, factory } = setup();
    await bridge.start();
    const old = factory.current;
    await bridge.restartPairing();
    factory.current.events.onQr("novo");

    old.events.onOpen();
    old.events.onClose({ loggedOut: true });

    expect(bridge.snapshot()).toMatchObject({ status: "awaiting_qr", qr: "novo" });
    expect(factory.sessionsCleared).toBe(1);
  });
});

describe("uma conexao por ambiente", () => {
  test("quem nao consegue a vez fica parado e tenta de novo; ao ganhar, abre o soquete", async () => {
    const { bridge: first, factory: factoryA, ledger, scheduler } = setup({ holderId: "api-1" });
    const factoryB = new FakeSocketFactory();
    const second = new WhatsAppBridge({
      factory: factoryB,
      messages: new InMemoryWhatsAppStore(),
      ledger,
      alerts: new RecordingAlerts(),
      scheduler,
      holderId: "api-2",
    });

    await first.start();
    await second.start();
    expect(factoryA.sockets).toHaveLength(1);
    expect(factoryB.sockets).toHaveLength(0);
    expect(second.snapshot()).toMatchObject({ status: "disconnected", reason: "other_instance" });

    await first.stop();
    await scheduler.advance(2 * MINUTE);
    expect(factoryB.sockets).toHaveLength(1);
  });

  test("a vez e renovada enquanto a ponte roda, para o outro processo nunca assumir", async () => {
    const { bridge, ledger, scheduler } = setup({ holderId: "api-1" });
    await bridge.start();
    await scheduler.advance(10 * MINUTE);
    expect(await ledger.claim("api-2", scheduler.now(), 60 * SECOND)).toBe(false);
  });

  test("stop fecha o soquete e devolve a vez", async () => {
    const { bridge, factory, ledger } = setup();
    await bridge.start();
    await bridge.stop();
    expect(factory.current.closed).toBe(true);
    expect(ledger.holder).toBeUndefined();
  });
});

describe("mensagens recebidas", () => {
  test("a ponte guarda o que chega e apaga o que passou da retencao", async () => {
    const { bridge, factory, store, scheduler } = setup({ retentionMs: 7 * DAY });
    await bridge.start();
    factory.current.events.onOpen();
    const now = scheduler.now();

    factory.current.events.onMessages([
      incoming({ id: "m1", at: new Date(now.getTime() - 1 * MINUTE), text: "bom dia" }),
    ]);
    await flush();
    expect(store.count()).toBe(1);

    await scheduler.advance(8 * DAY);
    expect(store.count()).toBe(0);
    const last = store.prunedBefore.at(-1);
    expect(last).toBeDefined();
    expect(scheduler.now().getTime() - (last?.getTime() ?? 0)).toBe(7 * DAY);
  });

  test("o nome da conversa que chega junto da primeira mensagem vale, mesmo avisado antes dela ser gravada", async () => {
    const { bridge, factory, store, scheduler } = setup();
    await bridge.start();
    const now = scheduler.now();
    const grupo = "120363000000000001@g.us";

    factory.current.events.onMessages([incoming({ id: "g1", chatId: grupo, at: new Date(now.getTime() - MINUTE) })]);
    factory.current.events.onChatName(grupo, "Familia");
    await flush();

    expect((await store.listChats()).map((chat) => chat.name)).toEqual(["Familia"]);
  });

  test("uma mensagem mais velha que a retencao (historico do pareamento) nao e guardada", async () => {
    const { bridge, factory, store, scheduler } = setup({ retentionMs: 7 * DAY });
    await bridge.start();
    const now = scheduler.now();
    factory.current.events.onMessages([
      incoming({ id: "velha", at: new Date(now.getTime() - 9 * DAY) }),
      incoming({ id: "nova", at: new Date(now.getTime() - 1 * DAY) }),
    ]);
    await flush();
    expect(store.count()).toBe(1);
  });
});
