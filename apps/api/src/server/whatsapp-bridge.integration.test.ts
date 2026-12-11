import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { FakeSocketFactory, flush, incoming } from "../api-core/whatsapp/testing/whatsapp-test-kit";
import { createSqliteTestContext, type SqliteTestContext } from "../infrastructure/persistence/testing/sqlite-test-context";
import { createApiRuntime, type ApiRuntime } from "./composition-root";

/**
 * A ponte do WhatsApp dentro do runtime da API: SQLite e rotas de verdade, soquete conduzido pelo teste (nenhuma conexao
 * com o WhatsApp).
 */

const GATEWAY_KEY = "worker-gateway-key-with-32-characters!!";
const OWNER = "owner-1";
const headers = (userId: string) => ({ "x-auth-gateway-key": GATEWAY_KEY, "x-auth-user-id": userId });

let ctx: SqliteTestContext;
let previousEnv: Record<string, string | undefined> = {};
let runtime: ApiRuntime | undefined;

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  const env = {
    API_DATABASE_PATH: ctx.path,
    AUTH_INTERNAL_SERVICE_KEY: GATEWAY_KEY,
    AI_JOBS_POLL_MS: "50",
    AGENT_OWNER_USER_ID: OWNER,
    WHATSAPP_BRIDGE: "on",
  };
  previousEnv = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  Object.assign(process.env, env);
}, 120_000);

afterEach(async () => {
  await runtime?.close();
  runtime = undefined;
  await ctx.reset();
});

afterAll(async () => {
  for (const [key, value] of Object.entries(previousEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await ctx?.stop();
});

async function start(factory: FakeSocketFactory): Promise<ApiRuntime> {
  runtime = await createApiRuntime({ databasePath: ctx.path, authInternalServiceKey: GATEWAY_KEY, logger: { warn() {}, error() {} }, whatsappSocketFactory: factory });
  await runtime.start();
  // A ponte abre o soquete sem segurar o startup.
  for (let i = 0; i < 100 && factory.sockets.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 10));
  return runtime;
}

const bridgeState = async (app: ApiRuntime, userId = OWNER) =>
  (await app.fastify.inject({ method: "GET", url: "/api/ai/whatsapp", headers: headers(userId) })).json();

describe("ponte do WhatsApp no runtime", () => {
  test("o dono pareia: pede o QR, le o desenho, conecta, e as mensagens chegam pela porta de leitura", async () => {
    const factory = new FakeSocketFactory();
    const app = await start(factory);
    expect(await bridgeState(app)).toMatchObject({ enabled: true, status: "disconnected" });

    factory.current.events.onQr("2@referencia,chave,adv,id");
    const waiting = await bridgeState(app);
    expect(waiting).toMatchObject({ status: "awaiting_qr" });
    expect(waiting.qrSvg).toMatch(/^<svg/);

    factory.current.events.onOpen();
    const connected = await bridgeState(app);
    expect(connected).toMatchObject({ status: "connected" });
    expect(connected.qrSvg).toBeUndefined();

    factory.current.events.onMessages([incoming({ id: "m1", at: new Date(), text: "reuniao as 15h?" })]);
    await flush();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const chats = await app.whatsAppReader.listChats();
    expect(chats).toMatchObject([{ id: "5511999990000@s.whatsapp.net", name: "Ana", messageCount: 1, link: "https://wa.me/5511999990000" }]);
    expect((await app.whatsAppReader.readChat({ chatId: chats[0]?.id }))?.messages.map((m) => m.text)).toEqual(["reuniao as 15h?"]);
  });

  test("so o dono ve a ponte; outra pessoa recebe 403 e nunca o QR", async () => {
    const factory = new FakeSocketFactory();
    const app = await start(factory);
    factory.current.events.onQr("2@segredo");

    const response = await app.fastify.inject({ method: "GET", url: "/api/ai/whatsapp", headers: headers("someone-else") });

    expect(response.statusCode).toBe(403);
    expect(response.body).not.toContain("segredo");
  });

  test("o celular desligar o aparelho vira uma tarefa com lembrete na agenda do dono, uma so", async () => {
    const factory = new FakeSocketFactory();
    const app = await start(factory);
    factory.current.events.onOpen();

    factory.current.events.onClose({ loggedOut: true });
    await flush();
    await new Promise((resolve) => setTimeout(resolve, 100));

    const tasks = (await ctx.query<{ name: string; user_id: string; notify_offsets_minutes: string }>("SELECT name, user_id, notify_offsets_minutes FROM tasks WHERE name LIKE 'WhatsApp%'")).rows;
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ name: "WhatsApp desconectado: pareie de novo", user_id: OWNER });
    expect(JSON.parse(String(tasks[0]?.notify_offsets_minutes))).toEqual([1]);
    expect(await bridgeState(app)).toMatchObject({ status: "disconnected", reason: "logged_out" });
    // A API que reinicia no meio da queda encontra o aviso ja dado.
    expect((await ctx.query<{ alert_open: number }>("SELECT alert_open FROM whatsapp_bridge")).rows[0]?.alert_open).toBe(1);
  });

  test("parear de novo apaga a sessao e abre outra conexao, que pede QR", async () => {
    const factory = new FakeSocketFactory();
    const app = await start(factory);
    factory.current.events.onOpen();

    const response = await app.fastify.inject({ method: "POST", url: "/api/ai/whatsapp/pairing", headers: headers(OWNER) });

    expect(response.statusCode).toBe(200);
    expect(factory.sessionsCleared).toBe(1);
    expect(factory.sockets).toHaveLength(2);
  });

  test("com a ponte desligada a rota diz so isso e o pareamento e 409", async () => {
    process.env.WHATSAPP_BRIDGE = "off";
    try {
      runtime = await createApiRuntime({ databasePath: ctx.path, authInternalServiceKey: GATEWAY_KEY, logger: { warn() {}, error() {} } });
      await runtime.start();
      expect(await bridgeState(runtime)).toEqual({ enabled: false });
      const pairing = await runtime.fastify.inject({ method: "POST", url: "/api/ai/whatsapp/pairing", headers: headers(OWNER) });
      expect(pairing.statusCode).toBe(409);
    } finally {
      process.env.WHATSAPP_BRIDGE = "on";
    }
  });
});
