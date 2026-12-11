import { afterEach, describe, expect, test, vi } from "vitest";
import type { WhatsAppBridgeControl } from "../../api-core/whatsapp/whatsapp-bridge-control";
import type { WhatsAppBridgeSnapshot } from "../../api-core/whatsapp/whatsapp-bridge";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { createFastifyInstance, registerApiRoutes } from "../../server/route-registrar";
import { getWhatsAppBridgeRoute } from "./get-whatsapp-bridge.route";
import { restartWhatsAppPairingRoute } from "../restart-whatsapp-pairing/restart-whatsapp-pairing.route";

const KEY = "gateway-key-with-at-least-32-characters";
const OWNER = "owner-1";
const headers = (userId: string) => ({ "x-auth-gateway-key": KEY, "x-auth-user-id": userId });
const SINCE = new Date("2026-12-08T12:00:00.000Z");

class FakeBridge implements WhatsAppBridgeControl {
  restarts = 0;
  constructor(public current: WhatsAppBridgeSnapshot) {}
  snapshot() {
    return this.current;
  }
  async restartPairing() {
    this.restarts++;
    this.current = { status: "disconnected", since: SINCE };
  }
}

function setup(bridge: FakeBridge | undefined) {
  const app = createFastifyInstance();
  const renderQr = vi.fn(async (text: string) => `<svg data-qr="${text}"/>`);
  registerApiRoutes(app, [getWhatsAppBridgeRoute(bridge, renderQr), restartWhatsAppPairingRoute(bridge)], {
    authInternalServiceKey: KEY,
    idempotencyStore: new InMemoryIdempotencyStore(),
  });
  return { app, renderQr };
}

afterEach(() => vi.unstubAllEnvs());

describe("GET /api/ai/whatsapp (estado da ponte)", () => {
  test("o dono ve o estado e, pedindo QR, o desenho dele", async () => {
    vi.stubEnv("AGENT_OWNER_USER_ID", OWNER);
    const { app, renderQr } = setup(new FakeBridge({ status: "awaiting_qr", since: SINCE, qr: "2@abc", reason: "logged_out" }));

    const response = await app.inject({ method: "GET", url: "/api/ai/whatsapp", headers: headers(OWNER) });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      enabled: true,
      status: "awaiting_qr",
      since: "2026-12-08T12:00:00.000Z",
      reason: "logged_out",
      qrSvg: '<svg data-qr="2@abc"/>',
    });
    expect(renderQr).toHaveBeenCalledWith("2@abc");
    await app.close();
  });

  test("conectada nao traz QR", async () => {
    vi.stubEnv("AGENT_OWNER_USER_ID", OWNER);
    const { app, renderQr } = setup(new FakeBridge({ status: "connected", since: SINCE }));

    const response = await app.inject({ method: "GET", url: "/api/ai/whatsapp", headers: headers(OWNER) });

    expect(response.json()).toEqual({ enabled: true, status: "connected", since: "2026-12-08T12:00:00.000Z" });
    expect(renderQr).not.toHaveBeenCalled();
    await app.close();
  });

  test("com a ponte desligada neste ambiente diz so isso", async () => {
    vi.stubEnv("AGENT_OWNER_USER_ID", OWNER);
    const { app } = setup(undefined);

    const response = await app.inject({ method: "GET", url: "/api/ai/whatsapp", headers: headers(OWNER) });

    expect(response.json()).toEqual({ enabled: false });
    await app.close();
  });

  test("quem nao e o dono recebe 403 e nunca ve o QR; sem dono configurado ninguem passa", async () => {
    const { app, renderQr } = setup(new FakeBridge({ status: "awaiting_qr", since: SINCE, qr: "2@abc" }));

    vi.stubEnv("AGENT_OWNER_USER_ID", OWNER);
    const stranger = await app.inject({ method: "GET", url: "/api/ai/whatsapp", headers: headers("someone-else") });
    expect(stranger.statusCode).toBe(403);
    expect(stranger.body).not.toContain("2@abc");

    vi.stubEnv("AGENT_OWNER_USER_ID", "");
    const noOwner = await app.inject({ method: "GET", url: "/api/ai/whatsapp", headers: headers(OWNER) });
    expect(noOwner.statusCode).toBe(403);
    expect(renderQr).not.toHaveBeenCalled();
    await app.close();
  });

  test("sem a identidade do gateway a rota e 401", async () => {
    const { app } = setup(undefined);
    expect((await app.inject({ method: "GET", url: "/api/ai/whatsapp" })).statusCode).toBe(401);
    await app.close();
  });
});

describe("POST /api/ai/whatsapp/pairing (parear de novo)", () => {
  test("o dono recomeca o pareamento e recebe o estado", async () => {
    vi.stubEnv("AGENT_OWNER_USER_ID", OWNER);
    const bridge = new FakeBridge({ status: "connected", since: SINCE });
    const { app } = setup(bridge);

    const response = await app.inject({ method: "POST", url: "/api/ai/whatsapp/pairing", headers: headers(OWNER) });

    expect(response.statusCode).toBe(200);
    expect(bridge.restarts).toBe(1);
    expect(response.json()).toMatchObject({ enabled: true, status: "disconnected" });
    await app.close();
  });

  test("outra pessoa recebe 403 e a sessao do dono fica como estava", async () => {
    vi.stubEnv("AGENT_OWNER_USER_ID", OWNER);
    const bridge = new FakeBridge({ status: "connected", since: SINCE });
    const { app } = setup(bridge);

    const response = await app.inject({ method: "POST", url: "/api/ai/whatsapp/pairing", headers: headers("someone-else") });

    expect(response.statusCode).toBe(403);
    expect(bridge.restarts).toBe(0);
    await app.close();
  });

  test("com a ponte desligada neste ambiente e 409", async () => {
    vi.stubEnv("AGENT_OWNER_USER_ID", OWNER);
    const { app } = setup(undefined);

    const response = await app.inject({ method: "POST", url: "/api/ai/whatsapp/pairing", headers: headers(OWNER) });

    expect(response.statusCode).toBe(409);
    await app.close();
  });
});
