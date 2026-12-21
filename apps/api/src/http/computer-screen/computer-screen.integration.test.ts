import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, request as httpRequest, type IncomingHttpHeaders, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Duplex } from "node:stream";
import { openAgentsDatabase } from "@repo/agents/store";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApiTestApp, type ApiTestApp } from "../../testing/create-api-test-app";

/**
 * A tela do computador pela API (ADR 0065): ela so atende a sessao que o auth encaminha, repassa ao box da pessoa a credencial da
 * tela que o auth assinou (ela nao tem segredo nem assina nada) e liga o WebSocket. O box de mentira e o da Ana: so aceita a
 * credencial dela. Quem confere a assinatura e o box de verdade (`apps/agent-box/src/server.viewer.test.ts`).
 */

const GATEWAY_KEY = "computer-screen-gateway-key-32-bytes";
const ANA = "user-ana";
const BRUNO = "user-bruno";

const credentialOf = (userId: string) => `credencial-da-tela-de-${userId}`;

/** Os cabecalhos que o auth manda numa sessao, com a credencial da tela que ele assinou. */
const session = (userId: string): Record<string, string> => ({
  "x-auth-gateway-key": GATEWAY_KEY,
  "x-auth-user-id": userId,
  "x-auth-session-id": `session-${userId}`,
  "x-auth-credential": "session",
  "x-auth-screen-credential": credentialOf(userId),
});

/** O box da Ana: a credencial de outra pessoa e recusada. */
async function startAnaBox() {
  const seen: IncomingHttpHeaders[] = [];
  const received: Buffer[] = [];
  const sockets = new Set<Duplex>();
  const allowed = (request: IncomingMessage) => {
    seen.push(request.headers);
    return request.headers.authorization === `Bearer ${credentialOf(ANA)}`;
  };
  const server = createServer((request, response) => {
    if (!allowed(request)) return void response.writeHead(403).end();
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ screen: "ready" }));
  });
  server.on("upgrade", (request, socket: Duplex) => {
    socket.on("error", () => socket.destroy());
    if (!allowed(request)) return void socket.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");
    sockets.add(socket);
    socket.on("end", () => socket.destroy());
    socket.on("close", () => sockets.delete(socket));
    socket.on("data", (chunk: Buffer) => received.push(chunk));
    const accept = createHash("sha1").update(`${request.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\nSec-WebSocket-Protocol: binary\r\n\r\n`);
    socket.write("tela-da-ana");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    seen,
    received: () => Buffer.concat(received).toString(),
    open: () => sockets.size,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

interface Screen {
  socket: Duplex;
  received: () => string;
}

/** O pedido de upgrade como o auth o manda. Recusa e `undefined`. */
function openScreen(base: string, headers: Record<string, string>, path = "/api/computer/screen"): Promise<Screen | undefined> {
  return new Promise((resolve) => {
    const call = httpRequest(`${base}${path}`, {
      headers: {
        connection: "Upgrade",
        upgrade: "websocket",
        "sec-websocket-version": "13",
        "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
        "sec-websocket-protocol": "binary",
        ...headers,
      },
    });
    call.once("upgrade", (_response, socket, head) => {
      const chunks: Buffer[] = [head];
      socket.on("data", (chunk: Buffer) => chunks.push(chunk));
      socket.on("error", () => socket.destroy());
      resolve({ socket, received: () => Buffer.concat(chunks).toString() });
    });
    call.once("response", (response) => {
      response.resume();
      resolve(undefined);
    });
    call.once("error", () => resolve(undefined));
    call.end();
  });
}

const until = async (condition: () => boolean) => {
  for (let i = 0; i < 200 && !condition(); i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  expect(condition()).toBe(true);
};

describe("tela do computador na API", () => {
  let ctx: SqliteTestContext;
  let app: ApiTestApp;
  let box: Awaited<ReturnType<typeof startAnaBox>>;
  let agentsDir: string;

  beforeAll(async () => {
    box = await startAnaBox();
    ctx = await createSqliteTestContext();
    agentsDir = mkdtempSync(join(tmpdir(), "computer-screen-agents-"));
    openAgentsDatabase(join(agentsDir, "agents.sqlite")).close();
    app = await createApiTestApp(
      { API_DATABASE_PATH: ctx.path, AUTH_INTERNAL_SERVICE_KEY: GATEWAY_KEY, AGENT_LOCAL_BOX_URL: box.url },
      { agentsDatabasePath: join(agentsDir, "agents.sqlite") },
    );
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await box?.close();
    await ctx?.stop();
    rmSync(agentsDir, { recursive: true, force: true });
  });

  const state = async (headers: Record<string, string>, query = "") => {
    const response = await fetch(`${app.url}/api/computer/screen${query}`, { headers });
    return { status: response.status, body: await response.text() };
  };

  it("diz como esta a tela de quem pede, e so dela: nada do pedido escolhe outra pessoa", async () => {
    await expect(state(session(ANA))).resolves.toEqual({ status: 200, body: JSON.stringify({ state: "ready" }) });
    // O Bruno, pedindo "a tela da Ana", e perguntado ao box com a credencial do Bruno, que o box dela recusa.
    const asked = await state(session(BRUNO), `?userId=${ANA}`);
    expect(asked.status).toBe(200);
    expect(JSON.parse(asked.body)).toEqual({ state: "unavailable", reason: "local_mode" });
  });

  it("sem a credencial do auth nao chama o box: nem o estado, nem o WebSocket", async () => {
    box.seen.length = 0;
    const { "x-auth-screen-credential": _screen, ...without } = session(ANA);

    await expect(state(without)).resolves.toEqual({ status: 200, body: JSON.stringify({ state: "unavailable", reason: "local_mode" }) });
    expect(await openScreen(app.url, without)).toBeUndefined();
    expect(box.seen).toHaveLength(0);
  });

  it("liga o WebSocket ao box da pessoa com a credencial que o auth mandou, sem levar o resto", async () => {
    box.seen.length = 0;
    const screen = await openScreen(app.url, session(ANA));

    expect(screen).toBeDefined();
    await until(() => screen!.received().includes("tela-da-ana"));
    screen!.socket.write("do-navegador");
    await until(() => box.received().includes("do-navegador"));
    const sent = JSON.stringify(box.seen);
    expect(sent).not.toContain(GATEWAY_KEY);
    expect(sent).not.toContain("x-auth-");
    expect(box.seen[0]?.authorization).toBe(`Bearer ${credentialOf(ANA)}`);

    screen!.socket.end();
    await until(() => box.open() === 0);
  });

  it("recusa o upgrade sem sessao: chave de acesso, link da agenda, chave de dispositivo, outra pessoa e gateway errado", async () => {
    box.seen.length = 0;
    const { "x-auth-session-id": _session, "x-auth-credential": _credential, ...device } = session(ANA);
    const refused: [string, Record<string, string>][] = [
      ["sem identidade", {}],
      ["chave errada do gateway", { ...session(ANA), "x-auth-gateway-key": "outra-chave-do-gateway-com-32-bytes!" }],
      ["chave de acesso", { ...session(ANA), "x-auth-credential": "access-key" }],
      ["link da agenda", { ...session(ANA), "x-auth-access": "shared" }],
      ["chave de dispositivo", { ...device, "x-auth-device-key-id": "key-1", "x-auth-permissions": "deploy:report" }],
    ];
    for (const [name, headers] of refused) expect(await openScreen(app.url, headers), name).toBeUndefined();
    expect(box.seen).toHaveLength(0);

    // A sessao do Bruno chega ao box da Ana com a credencial do Bruno, e o box recusa.
    expect(await openScreen(app.url, session(BRUNO))).toBeUndefined();
    expect(box.open()).toBe(0);
  });

  it("um caminho de upgrade que nao e o da tela cai", async () => {
    expect(await openScreen(app.url, session(ANA), "/api/computer/outra")).toBeUndefined();
  });
});
