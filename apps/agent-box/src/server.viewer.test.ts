import { generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAuthPublicKeys } from "@repo/runtime/auth-run-token";
import { signRunToken } from "@repo/runtime/run-token";
import { userBoxId } from "@repo/runtime/user-box";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import type { Box } from "./box/box";
import { FAKE_HEIGHT, FAKE_WIDTH, type FakeVnc, startFakeVnc } from "./screen/testing";
import { type AgentBox, createAgentBox } from "./server";

/**
 * A rota da tela do box (`/v1/screen`, ADR 0065): quem entra, o que volta e o que e descartado. O x11vnc e de mentira.
 */

const TOOL_SECRET = "s".repeat(40);

/** A chave de assinatura do auth de mentira: o JWKS publica so a da vez, como depois de uma troca sem a anterior. */
let signing: { kid: string; privateKey: KeyObject; jwk: object };
function rotate(kid: string): void {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  signing = { kid, privateKey, jwk: { ...publicKey.export({ format: "jwk" }), kid } };
}

function jwt(typ: string, payload: object, privateKey: KeyObject = signing.privateKey): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const input = `${part({ alg: "EdDSA", typ, kid: signing.kid })}.${part(payload)}`;
  return `${input}.${sign(null, Buffer.from(input), privateKey).toString("base64url")}`;
}

/** Um token por execucao assinado pelo auth (ADR 0061), como o box o recebe depois do #468. */
function authRunToken(userId = "u-1"): string {
  const now = Math.floor(Date.now() / 1000);
  return jwt("run+jwt", { sub: userId, run: "r-1", role: "coder", prj: "p-1", aud: "computer", iat: now, exp: now + 600, jti: "j-1" });
}

/** A credencial da tela como o auth a assina; `claims` troca um campo de cada vez. */
function screenToken(claims: Record<string, unknown> = {}, privateKey?: KeyObject): string {
  const sub = (claims.sub as string | undefined) ?? "u-1";
  const now = Math.floor(Date.now() / 1000);
  return jwt("screen+jwt", { sub, cmp: userBoxId(sub), aud: "screen", iat: now, exp: now + 60, jti: "j-2", ...claims }, privateKey);
}

let dir: string;
let vnc: FakeVnc;
let service: AgentBox;
let base: string;
const sockets: WebSocket[] = [];
/** Quanto o relogio do box anda a frente. */
const clock = { ahead: 0 };

beforeEach(async () => {
  rotate("k1");
  clock.ahead = 0;
  dir = await mkdtemp(join(tmpdir(), "box-viewer-"));
  vnc = await startFakeVnc(join(dir, "vnc.sock"));
  service = createAgentBox({
    ownerUserId: "u-1",
    tokenSecret: TOOL_SECRET,
    authKeys: createAuthPublicKeys({ fetchJwks: async () => ({ keys: [signing.jwk] }), minRefetchMs: 0 }),
    now: () => Date.now() + clock.ahead,
    viewer: { vncSocket: join(dir, "vnc.sock"), status: () => "ready", pingMs: 50 },
  });
  base = `127.0.0.1:${await service.listen()}`;
});

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.terminate();
  await service.close();
  await vnc.close();
  await rm(dir, { recursive: true, force: true });
});

const bearer = (token: string | undefined) => (token ? { authorization: `Bearer ${token}` } : {});
interface Viewer {
  socket: WebSocket;
  bytes(): Buffer;
  closed: Promise<number>;
}

function open(token: string | undefined, path = "/v1/screen"): Promise<Viewer> {
  const socket = new WebSocket(`ws://${base}${path}`, ["binary"], { headers: bearer(token) });
  sockets.push(socket);
  const chunks: Buffer[] = [];
  socket.on("message", (data: Buffer) => chunks.push(data));
  const closed = new Promise<number>((resolve) => socket.on("close", resolve));
  return new Promise((resolve, reject) => {
    socket.on("open", () => resolve({ socket, bytes: () => Buffer.concat(chunks), closed }));
    socket.on("error", reject);
  });
}

/** O aperto de mao RFB de um cliente que so quer ver, ate a primeira imagem. */
async function watch(viewer: Viewer): Promise<void> {
  await vi.waitFor(() => expect(viewer.bytes().toString("latin1")).toContain("RFB 003.008"));
  viewer.socket.send(Buffer.from("RFB 003.008\n"));
  viewer.socket.send(Buffer.from([1]));
  viewer.socket.send(Buffer.from([0]));
  viewer.socket.send(Buffer.from([3, 0, 0, 0, 0, 0, 1, 64, 0, 200]));
  await vi.waitFor(() => expect(viewer.bytes().length).toBeGreaterThan(FAKE_WIDTH * FAKE_HEIGHT * 4));
}

describe("a rota da tela", () => {
  it("o dono ve a tela e acompanha o que muda; o que ele manda de teclado e mouse nao chega ao x11vnc", async () => {
    const viewer = await open(screenToken());
    await watch(viewer);
    const before = viewer.bytes().length;

    const key = Buffer.from([4, 1, 0, 0, 0, 0, 0, 0x61]);
    const click = Buffer.from([5, 1, 0, 10, 0, 20]);
    const request = Buffer.from([3, 1, 0, 0, 0, 0, 1, 64, 0, 200]);
    viewer.socket.send(Buffer.concat([key, click, request]));
    await vi.waitFor(() => expect(vnc.received().includes(request)).toBe(true));
    vnc.paint([0, 200, 0]);

    await vi.waitFor(() => expect(viewer.bytes().length).toBeGreaterThan(before + FAKE_WIDTH * FAKE_HEIGHT));
    expect(vnc.received().includes(key)).toBe(false);
    expect(vnc.received().includes(click)).toBe(false);
  });

  it("uma tela parada continua conectada, com ping", async () => {
    const viewer = await open(screenToken());
    const pinged = vi.fn();
    viewer.socket.on("ping", pinged);
    await watch(viewer);

    await vi.waitFor(() => expect(pinged.mock.calls.length).toBeGreaterThan(3));
    expect(viewer.socket.readyState).toBe(WebSocket.OPEN);
  });

  it("quem pede o que nao pode e desconectado", async () => {
    const viewer = await open(screenToken());
    await watch(viewer);
    viewer.socket.send(Buffer.from([251, 0, 5, 160, 3, 132, 0, 0]));
    expect(await viewer.closed).toBe(1008);
  });

  const agora = () => Math.floor(Date.now() / 1000);

  it.each([
    ["sem credencial", () => undefined, 401],
    ["com o token de uma execucao", () => signRunToken({ secret: TOOL_SECRET, userId: "u-1", runId: "r-1", role: "coder" }), 401],
    ["com o token de uma execucao assinado pelo auth", () => authRunToken(), 401],
    ["com a tela de outra pessoa", () => screenToken({ sub: "u-2" }), 403],
    ["com a tela de outra pessoa dita deste computador", () => screenToken({ sub: "u-2", cmp: userBoxId("u-1") }), 403],
    ["com a tela de outro computador", () => screenToken({ cmp: userBoxId("u-2") }), 403],
    ["com outra finalidade", () => screenToken({ aud: "computer" }), 401],
    ["com uma credencial vencida", () => screenToken({ iat: agora() - 120, exp: agora() - 60 }), 401],
    ["com uma assinatura que nao e do auth", () => screenToken({}, generateKeyPairSync("ed25519").privateKey), 401],
  ])("recusa %s", async (_name, credential, status) => {
    const token = credential();
    const state = await fetch(`http://${base}/v1/screen`, { headers: bearer(token) });
    expect(state.status).toBe(status);
    await expect(open(token)).rejects.toThrow(String(status));
    expect(vnc.connections()).toBe(0);
  });

  it("a credencial so vale na abertura: quem ja esta vendo continua depois de ela vencer e de o auth trocar a chave", async () => {
    const old = screenToken();
    const viewer = await open(old);
    await watch(viewer);
    const pinged = vi.fn();

    rotate("k2");
    clock.ahead = 3_600_000;
    viewer.socket.on("ping", pinged);
    await vi.waitFor(() => expect(pinged.mock.calls.length).toBeGreaterThan(3));
    expect(viewer.socket.readyState).toBe(WebSocket.OPEN);

    // A de antes nao abre outra, e a da chave nova abre.
    await expect(open(old)).rejects.toThrow("401");
    clock.ahead = 0;
    await watch(await open(screenToken()));
  });

  it("a credencial da tela nao chama ferramentas", async () => {
    const tools = createAgentBox({ ownerUserId: "u-1", authKeys: createAuthPublicKeys({ fetchJwks: async () => ({ keys: [signing.jwk] }) }), box: {} as Box });
    const port = await tools.listen();
    for (const path of ["/mcp", "/v1/workspace/instructions", "/v1/runs/self/screen", "/v1/runs/self/cancel", "/v1/runs/self/release"]) {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", headers: bearer(screenToken()) });
      expect(response.status, path).toBe(401);
    }
    await tools.close();
  });

  it("um box sem as chaves do auth nao deixa ninguem ver a tela", async () => {
    const blind = createAgentBox({ ownerUserId: "u-1", tokenSecret: TOOL_SECRET, viewer: { vncSocket: join(dir, "vnc.sock"), status: () => "ready" } });
    const port = await blind.listen();
    const response = await fetch(`http://127.0.0.1:${port}/v1/screen`, { headers: bearer(screenToken()) });
    expect(response.status).toBe(401);
    await blind.close();
  });

  it("diz como a tela esta a quem pode ve-la", async () => {
    const response = await fetch(`http://${base}/v1/screen`, { headers: bearer(screenToken()) });
    expect(await response.json()).toEqual({ screen: "ready" });
  });

  it("outro caminho nao vira WebSocket", async () => {
    await expect(open(screenToken(), "/mcp")).rejects.toThrow();
  });

  it("um box sem tela nao tem a rota", async () => {
    const bare = createAgentBox({ ownerUserId: "u-1", tokenSecret: TOOL_SECRET });
    const port = await bare.listen();
    const response = await fetch(`http://127.0.0.1:${port}/v1/screen`, { headers: bearer(screenToken()) });
    expect(response.status).toBe(404);
    await bare.close();
  });

  it("fechar o box derruba quem esta vendo", async () => {
    const viewer = await open(screenToken());
    await watch(viewer);
    await service.close();
    await viewer.closed;
    await vi.waitFor(() => expect(vnc.connections()).toBe(0));
  });
});
