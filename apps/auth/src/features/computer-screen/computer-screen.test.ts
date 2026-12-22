import { createHash } from "node:crypto";
import { createServer, request as httpRequest, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { SHARE_TOKEN_HEADER } from "@repo/contracts/share-link";
import { createAuthPublicKeys, jwksFetcher } from "@repo/runtime/auth-run-token";
import { verifyScreenToken } from "@repo/runtime/screen-token";
import { userBoxId } from "@repo/runtime/user-box";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ANONYMOUS_CONTEXT } from "../../common/request-context";
import { CryptoSecretGenerator } from "../../common/secret-generator";
import { seedPerson, signIn, TEST_PASSWORD, type Person } from "../../testing/access-key-fixtures";
import { forwardedBadge } from "../../testing/badges";
import { createTestApp, type TestApp } from "../../testing/create-test-app";
import { IssueDeviceKeyUseCase } from "../device-keys/usecases/issue-device-key.usecase";

const TICKET_PATH = "/api/computer/screen-ticket";
const SCREEN_PATH = "/api/computer/screen";
const CREDENTIAL = "x-auth-screen-credential";

interface Forwarded {
  path: string;
  headers: IncomingHttpHeaders;
}

/** A API de mentira: aceita o WebSocket, manda uma "imagem" e guarda o que chegou. */
async function startFakeScreenApi() {
  const upgrades: Forwarded[] = [];
  const requests: Forwarded[] = [];
  const received: Buffer[] = [];
  const sockets = new Set<Duplex>();
  const server = createServer((incoming, response) => {
    requests.push({ path: incoming.url ?? "", headers: incoming.headers });
    response.end("ok");
  });
  server.on("upgrade", (incoming, socket: Duplex) => {
    upgrades.push({ path: incoming.url ?? "", headers: incoming.headers });
    sockets.add(socket);
    socket.on("error", () => socket.destroy());
    socket.on("end", () => socket.destroy());
    socket.on("close", () => sockets.delete(socket));
    socket.on("data", (chunk: Buffer) => received.push(chunk));
    const accept = createHash("sha1").update(`${incoming.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\nSec-WebSocket-Protocol: binary\r\n\r\n`);
    socket.write("imagem-da-tela");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    upgrades,
    requests,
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
  closed: Promise<void>;
}

/** O navegador abrindo o WebSocket: o bilhete vai no subprotocolo e o cookie vai junto. Recusa e `undefined`. */
function openScreen(base: string, options: { ticket?: string; cookie?: string; headers?: Record<string, string> } = {}): Promise<Screen | undefined> {
  return new Promise((resolve) => {
    const call = httpRequest(`${base}${SCREEN_PATH}`, {
      headers: {
        connection: "Upgrade",
        upgrade: "websocket",
        "sec-websocket-version": "13",
        "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
        "sec-websocket-protocol": ["binary", ...(options.ticket ? [`bilhete.${options.ticket}`] : [])].join(", "),
        ...(options.cookie ? { cookie: options.cookie } : {}),
        ...options.headers,
      },
    });
    call.once("upgrade", (_response, socket, head) => {
      const chunks: Buffer[] = [head];
      socket.on("data", (chunk: Buffer) => chunks.push(chunk));
      socket.on("error", () => socket.destroy());
      const closed = new Promise<void>((done) => socket.once("close", () => done()));
      resolve({ socket, received: () => Buffer.concat(chunks).toString(), closed });
    });
    call.once("response", (response) => {
      response.resume();
      resolve(undefined);
    });
    call.once("error", () => resolve(undefined));
    call.end();
  });
}

describe("tela do computador no auth", () => {
  let api: Awaited<ReturnType<typeof startFakeScreenApi>>;
  let app: TestApp;
  let ana: Person;
  let bruno: Person;
  const time = { offset: 0 };

  beforeEach(async () => {
    time.offset = 0;
    api = await startFakeScreenApi();
    app = await createTestApp(
      { API_SERVICE_URL: api.url },
      { ensureSigningKey: true, internalPort: 0, screenRecheckMs: 20, clock: { now: () => new Date(Date.now() + time.offset) } },
    );
    ana = await signIn(app, await seedPerson(app.core.database, "ana"));
    bruno = await signIn(app, await seedPerson(app.core.database, "bruno"));
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await app.close();
    await api.close();
  });

  const askTicket = (headers: Record<string, string>, query = "", body?: unknown) =>
    fetch(`${app.url}${TICKET_PATH}${query}`, {
      method: "POST",
      headers: { ...headers, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  async function ticketFor(person: Person): Promise<{ ticket: string; cookie: string; setCookie: string }> {
    const response = await askTicket({ authorization: `Bearer ${person.accessToken}` });
    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const { ticket } = (await response.json()) as { ticket: string };
    const setCookie = response.headers.get("set-cookie") ?? "";
    return { ticket, cookie: setCookie.split(";")[0] ?? "", setCookie };
  }

  /** Como o box confere: so com as chaves publicas que o auth publica. */
  const verified = (credential: string | string[] | undefined) =>
    verifyScreenToken(String(credential), { keys: createAuthPublicKeys({ fetchJwks: jwksFetcher(`${app.url}/.well-known/jwks.json`) }) });
  const claimsOf = (person: Person) => ({ userId: person.id, computerId: userBoxId(person.id) });
  const screenState = (headers: Record<string, string>, query = "") => fetch(`${app.url}${SCREEN_PATH}${query}`, { headers });
  const bearerOf = (person: Person) => ({ authorization: `Bearer ${person.accessToken}` });

  async function watch(person: Person): Promise<Screen> {
    const screen = await openScreen(app.url, await ticketFor(person));
    expect(screen).toBeDefined();
    return screen!;
  }

  it("troca o bilhete da sessao por uma tela ligada a API, com a identidade do auth e nada do cliente", async () => {
    const logs = [vi.spyOn(console, "log"), vi.spyOn(console, "warn"), vi.spyOn(console, "error")];
    const { ticket, cookie, setCookie } = await ticketFor(ana);
    expect(setCookie).toContain(`Path=${SCREEN_PATH};`);
    expect(setCookie).toContain("HttpOnly; SameSite=Strict; Secure");
    expect(setCookie).not.toContain(ticket.split(".")[1]);

    const screen = await openScreen(app.url, {
      ticket,
      cookie: `${cookie}; outro=1`,
      headers: { "x-auth-user-id": bruno.id, "x-auth-credential": "access-key", authorization: `Bearer ${bruno.accessToken}` },
    });

    expect(screen).toBeDefined();
    await vi.waitFor(() => expect(screen!.received()).toContain("imagem-da-tela"));
    screen!.socket.write("do-navegador");
    await vi.waitFor(() => expect(api.received()).toContain("do-navegador"));

    expect(api.upgrades).toHaveLength(1);
    const forwarded = api.upgrades[0]!;
    expect(forwarded.path).toBe(SCREEN_PATH);
    // A identidade e o cracha do aperto de mao (GET, so o caminho da tela), da sessao de quem trocou o bilhete.
    expect(await forwardedBadge({ method: "GET", ...forwarded }, app.core.signingKeyService)).toMatchObject({ userId: ana.id, credential: "session", admin: false });
    expect(forwarded.headers).toMatchObject({ "sec-websocket-protocol": "binary" });
    for (const name of ["x-auth-user-id", "x-auth-credential", "x-auth-session-id"]) expect(forwarded.headers[name], name).toBeUndefined();
    expect(forwarded.headers.cookie).toBeUndefined();
    expect(forwarded.headers.authorization).toBeUndefined();
    expect(JSON.stringify(forwarded)).not.toContain(ticket);
    const logged = JSON.stringify([app.logger.records, logs.map((spy) => spy.mock.calls)]);
    expect(logged).not.toContain(ticket);
    expect(logged).not.toContain("imagem-da-tela");
  });

  it("ao trocar o bilhete o auth assina a credencial da tela daquela pessoa e computador, e a do cliente nao chega a API", async () => {
    const logs = [vi.spyOn(console, "log"), vi.spyOn(console, "warn"), vi.spyOn(console, "error")];
    const screen = await openScreen(app.url, { ...(await ticketFor(ana)), headers: { [CREDENTIAL]: "forjada" } });
    await vi.waitFor(() => expect(screen!.received()).toContain("imagem-da-tela"));

    const credential = String(api.upgrades[0]!.headers[CREDENTIAL]);
    await expect(verified(credential)).resolves.toEqual(claimsOf(ana));
    expect(screen!.received()).not.toContain(credential);
    expect(JSON.stringify([app.logger.records, logs.map((spy) => spy.mock.calls)])).not.toContain(credential);
  });

  it("o estado da tela leva a credencial de quem esta na sessao, e nenhum outro pedido a leva", async () => {
    expect((await screenState({ ...bearerOf(ana), [CREDENTIAL]: "forjada" }, `?userId=${bruno.id}`)).status).toBe(200);
    await expect(verified(api.requests[0]!.headers[CREDENTIAL])).resolves.toEqual(claimsOf(ana));

    expect((await fetch(`${app.url}/api/tasks`, { headers: { ...bearerOf(ana), [CREDENTIAL]: "forjada" } })).status).toBe(200);
    expect(api.requests[1]!.path).toBe("/api/tasks");
    expect(api.requests[1]!.headers[CREDENTIAL]).toBeUndefined();
  });

  it("a troca da chave de assinatura nao derruba a tela aberta, e a proxima sai assinada com a chave nova", async () => {
    const mine = await watch(ana);
    await vi.waitFor(() => expect(api.open()).toBe(1));
    const kidOf = (credential: unknown) => (JSON.parse(Buffer.from(String(credential).split(".")[0]!, "base64url").toString()) as { kid: string }).kid;

    const now = new Date();
    await app.core.signingKeyService.rotate(now, {
      correlationId: "troca-de-chave", actorUserId: null, action: "key.rotated", targetType: "signing_key", targetId: null,
      result: "succeeded", reason: null, metadata: {}, context: ANONYMOUS_CONTEXT, occurredAt: now,
    });
    // Varias conferencias de sessao passam depois da troca.
    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(mine.socket.destroyed).toBe(false);
    mine.socket.write("ainda-aqui");
    await vi.waitFor(() => expect(api.received()).toContain("ainda-aqui"));

    await watch(ana);
    await vi.waitFor(() => expect(api.upgrades).toHaveLength(2));
    const [before, after] = api.upgrades.map((upgrade) => upgrade.headers[CREDENTIAL]);
    expect(kidOf(after)).not.toBe(kidOf(before));
    await expect(verified(after)).resolves.toEqual(claimsOf(ana));
  });

  it("o bilhete e da sessao que o pediu: nenhum parametro, corpo ou cabecalho o faz de outra pessoa", async () => {
    const response = await askTicket(
      { authorization: `Bearer ${ana.accessToken}`, "x-auth-user-id": bruno.id },
      `?userId=${bruno.id}&computerId=${bruno.id}`,
      { userId: bruno.id },
    );
    expect(response.status).toBe(201);
    const { ticket } = (await response.json()) as { ticket: string };

    expect(await openScreen(app.url, { ticket, cookie: response.headers.get("set-cookie")!.split(";")[0] })).toBeDefined();
    await vi.waitFor(() => expect(api.upgrades).toHaveLength(1));
    expect(await forwardedBadge({ method: "GET", ...api.upgrades[0]! }, app.core.signingKeyService)).toMatchObject({ userId: ana.id, credential: "session" });
  });

  it("recusa o bilhete usado, o de outro navegador, o de outra pessoa, o vencido e o pedido sem bilhete", async () => {
    const used = await ticketFor(ana);
    expect(await openScreen(app.url, used)).toBeDefined();
    expect(await openScreen(app.url, used)).toBeUndefined();

    const stolen = await ticketFor(ana);
    expect(await openScreen(app.url, { ticket: stolen.ticket })).toBeUndefined();
    const mixed = await ticketFor(ana);
    const other = await ticketFor(bruno);
    expect(await openScreen(app.url, { ticket: mixed.ticket, cookie: other.cookie })).toBeUndefined();

    const old = await ticketFor(ana);
    time.offset = 16_000;
    expect(await openScreen(app.url, old)).toBeUndefined();
    time.offset = 0;

    const fresh = await ticketFor(ana);
    expect(await openScreen(app.url, { cookie: fresh.cookie })).toBeUndefined();
    expect(await openScreen(app.url, { cookie: fresh.cookie, headers: { authorization: `Bearer ${ana.accessToken}` } })).toBeUndefined();
    expect(api.upgrades).toHaveLength(1);
  });

  it("so a sessao pede bilhete: link da agenda, chave de dispositivo, chave de acesso e token de execucao nao abrem a tela", async () => {
    const bearer = { authorization: `Bearer ${ana.accessToken}`, "content-type": "application/json" };
    const post = async (url: string, body: unknown) =>
      (await (await fetch(url, { method: "POST", headers: bearer, body: JSON.stringify(body) })).json()) as Record<string, string>;
    const share = (await post(`${app.url}/auth/share-link`, {})).token!;
    const accessKey = (await post(`${app.url}/auth/access-keys`, { name: "claude" })).key!;
    const runToken = (
      await post(`${app.internalUrl}/internal/run-tokens`, {
        userId: ana.id, runId: "run-1", projectId: "projeto-1", role: "coder", destination: "computer",
      })
    ).token!;
    const deviceKey = (
      await new IssueDeviceKeyUseCase(app.core.userRepository, app.core.deviceKeyRepository, app.core.clock, new CryptoSecretGenerator())
        .execute({ email: ana.email, label: "pc", context: ANONYMOUS_CONTEXT })
    ).key;
    const credentials: [string, Record<string, string>][] = [
      ["nenhuma", {}],
      ["link da agenda", { [SHARE_TOKEN_HEADER]: share }],
      ["chave de dispositivo", { authorization: `Bearer ${deviceKey}` }],
      ["chave de acesso", { authorization: `Bearer ${accessKey}` }],
      ["token de execucao", { authorization: `Bearer ${runToken}` }],
    ];

    for (const [name, headers] of credentials) {
      expect((await askTicket(headers)).status, name).toBe(401);
      expect(await openScreen(app.url, { headers }), name).toBeUndefined();
      const state = await fetch(`${app.url}${SCREEN_PATH}`, { headers });
      expect([401, 403], `estado com ${name}`).toContain(state.status);
    }
    expect(api.upgrades).toHaveLength(0);
    expect(api.requests).toHaveLength(0);
  });

  it.each([
    ["sair da conta", async (person: Person) => {
      const response = await fetch(`${app.url}/auth/logout-all`, { method: "POST", headers: { authorization: `Bearer ${person.accessToken}` } });
      expect(response.status).toBe(204);
    }],
    ["ser suspensa", async (person: Person) => {
      await app.core.database.query("UPDATE users SET status = 'suspended' WHERE id = $1", [person.id]);
    }],
    ["perder o papel", async (person: Person) => {
      await app.core.database.query("DELETE FROM user_roles WHERE user_id = $1", [person.id]);
    }],
  ])("%s fecha a tela aberta, e so a dela", async (_name, leave) => {
    const mine = await watch(ana);
    const theirs = await watch(bruno);
    await vi.waitFor(() => expect(api.open()).toBe(2));
    const unused = await ticketFor(ana);

    await leave(ana);

    await mine.closed;
    await vi.waitFor(() => expect(api.open()).toBe(1));
    expect(theirs.socket.destroyed).toBe(false);
    // Nem outra tela: nem bilhete novo, nem o que ja estava na mao, nem a credencial do estado.
    expect((await askTicket(bearerOf(ana))).status).toBeGreaterThanOrEqual(401);
    expect(await openScreen(app.url, unused)).toBeUndefined();
    expect((await screenState(bearerOf(ana))).status).toBeGreaterThanOrEqual(401);
    expect(api.upgrades).toHaveLength(2);
    expect(api.requests).toHaveLength(0);
  });

  it("fechar o navegador fecha a ligacao com a API", async () => {
    const screen = await watch(ana);
    await vi.waitFor(() => expect(api.open()).toBe(1));

    screen.socket.end();

    await vi.waitFor(() => expect(api.open()).toBe(0));
  });

  it("sair de uma sessao fecha a tela daquela sessao, e a da outra sessao da mesma pessoa continua", async () => {
    const login = await fetch(`${app.url}/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: ana.email, password: TEST_PASSWORD }),
    });
    const session = (await login.json()) as { accessToken: string; refreshToken: string };
    const phone = await watch(ana);
    const computer = await watch({ ...ana, accessToken: session.accessToken });

    const response = await fetch(`${app.url}/auth/logout`, {
      method: "POST",
      headers: { authorization: `Bearer ${session.accessToken}`, "content-type": "application/json" },
      body: JSON.stringify({ refreshToken: session.refreshToken }),
    });
    expect(response.status).toBe(204);

    await computer.closed;
    expect(phone.socket.destroyed).toBe(false);
  });
});
