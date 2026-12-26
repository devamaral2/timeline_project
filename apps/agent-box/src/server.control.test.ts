import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { generateKeyPairSync, sign } from "node:crypto";
import { createServer, type Server } from "node:http";
import { type AddressInfo, createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createAuthPublicKeys } from "@repo/runtime/auth-run-token";
import { userBoxId } from "@repo/runtime/user-box";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { Box } from "./box/box";
import { CANCELLED_WHILE_WAITING_MESSAGE, STALE_SCREEN_MESSAGE } from "./box/screen-reading";
import { findChromium, startTestGuard, type TestGuard } from "./browser/testing";
import { ComputerScreen } from "./screen/computer";
import { type FakeVnc, startFakeVnc } from "./screen/testing";
import { type AgentBox, createAgentBox } from "./server";

/**
 * A pessoa assume a tela (ADR 0065): as ferramentas da tela do agente esperam no box, a chamada acontece no maximo uma vez e a
 * leitura de antes fica velha. Chromium e MCP de verdade; Xvfb, openbox, D-Bus e x11vnc de mentira (o resto e do `smoke-image.mjs`).
 */

/** A chave de assinatura do auth de mentira, e a credencial da tela que ele assina. */
const AUTH_KEY = generateKeyPairSync("ed25519");
const authKeys = createAuthPublicKeys({ fetchJwks: async () => ({ keys: [{ ...AUTH_KEY.publicKey.export({ format: "jwk" }), kid: "k1" }] }) });

function signed(typ: string, payload: object): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const input = `${part({ alg: "EdDSA", typ, kid: "k1" })}.${part(payload)}`;
  return `${input}.${sign(null, Buffer.from(input), AUTH_KEY.privateKey).toString("base64url")}`;
}
function screenToken(): string {
  const now = Math.floor(Date.now() / 1000);
  return signed("screen+jwt", { sub: "u-1", cmp: userBoxId("u-1"), aud: "screen", iat: now, exp: now + 60, jti: "j-1" });
}
const TEST_TIMEOUT_MS = 90_000;
const CHROMIUM = findChromium();

let base: string;
let root: string;
let home: string;
let page: Server;
let pageUrl: string;
/** O filtro de saida de verdade sobre a internet de mentira: a pagina do teste mora em `pagina.test`. */
let guard: TestGuard;
let vnc: FakeVnc;
let fakes: { xvfb: string; openbox: string; dbus: string };
const screens: ComputerScreen[] = [];
const services: { box: Box; service: AgentBox }[] = [];
const sockets: WebSocket[] = [];

const freePort = () =>
  new Promise<number>((resolve) => {
    const server = createNetServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });

async function program(name: string, script: string): Promise<string> {
  const path = join(base, name);
  await writeFile(path, `#!/bin/sh\n${script}\n`);
  await chmod(path, 0o755);
  return path;
}

async function startScreen(): Promise<ComputerScreen> {
  const screen = new ComputerScreen({
    env: { PATH: process.env.PATH, HOME: home },
    chromiumPath: CHROMIUM,
    proxyUrl: guard.url,
    xvfbPath: fakes.xvfb,
    openboxPath: fakes.openbox,
    dbusPath: fakes.dbus,
    cdpPort: await freePort(),
    tmpDir: join(base, "tmp"),
    framebufferDir: join(base, "fb"),
    chromiumArgs: ["--headless=new"],
    supervisor: { minDelayMs: 50, maxDelayMs: 200, log: () => {} },
  });
  screens.push(screen);
  await screen.start();
  return screen;
}

async function startBox(screen: ComputerScreen, options: { graceMs?: number } = {}): Promise<{ url: string; box: Box }> {
  const box = new Box({
    workspaceRoot: root,
    idleMs: 30 * 60 * 1000,
    maxRuns: 4,
    browser: { executablePath: CHROMIUM },
    env: { PATH: process.env.PATH, HOME: home },
    screen,
    controlGraceMs: options.graceMs ?? 60_000,
  });
  await box.init();
  const service = createAgentBox({
    box,
    ownerUserId: "u-1",
    authKeys,
    viewer: { vncSocket: join(base, "vnc.sock"), status: () => "ready" },
  });
  const port = await service.listen();
  services.push({ box, service });
  return { url: `http://127.0.0.1:${port}`, box };
}

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "agent-box-control-")));
  root = join(base, "workspace");
  home = join(root, ".home");
  await mkdir(root);
  vnc = await startFakeVnc(join(base, "vnc.sock"));
  fakes = {
    xvfb: await program("Xvfb", `mkdir -p '${join(base, "tmp", ".X11-unix")}' && : > '${join(base, "tmp", ".X11-unix", "X99")}'\nexec sleep 1000`),
    dbus: await program("dbus-daemon", `mkdir -p '${join(base, "tmp", "agent-box-screen")}' && : > '${join(base, "tmp", "agent-box-screen", "bus")}'\nexec sleep 1000`),
    openbox: await program("openbox", "exec sleep 1000"),
  };
  page = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><title>Pagina do teste</title><input id=\"senha\" type=\"password\" aria-label=\"Senha\"><button onclick=\"document.title='clicado'\">Entrar</button>");
  });
  await new Promise<void>((resolve) => page.listen(0, "127.0.0.1", resolve));
  pageUrl = `http://pagina.test:${(page.address() as AddressInfo).port}/`;
  guard = await startTestGuard();
});

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.terminate();
  for (const { box, service } of services.splice(0)) {
    await service.close();
    await box.close();
  }
  for (const screen of screens.splice(0)) await screen.stop();
  await vnc.close();
  await new Promise<void>((resolve) => {
    page.close(() => resolve());
    page.closeAllConnections();
  });
  await guard.close();
  await rm(base, { recursive: true, force: true });
});

const token = (runId: string) => {
  const now = Math.floor(Date.now() / 1000);
  return signed("run+jwt", { sub: "u-1", run: runId, role: "coder", prj: "proj-a", aud: "computer", iat: now, exp: now + 3600, jti: "j-2" });
};

async function callTool(url: string, runId: string, name: string, args: Record<string, unknown> = {}, key?: string): Promise<{ isError: boolean; text: string }> {
  const client = new Client({ name: "teste", version: "1" });
  const headers = { authorization: `Bearer ${token(runId)}`, ...(key ? { "idempotency-key": `${runId}:${key}` } : {}) };
  await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers } }));
  try {
    const result = (await client.callTool({ name, arguments: args })) as { content: { text?: string }[]; isError?: boolean };
    return { isError: result.isError === true, text: result.content.map((block) => block.text ?? "").join("") };
  } finally {
    await client.close();
  }
}

const route = async (url: string, runId: string, path: string, method = "GET") =>
  (await fetch(`${url}/v1/runs/self/${path}`, { method, headers: { authorization: `Bearer ${token(runId)}` } })).json() as Promise<{ waiting?: boolean }>;
const waiting = async (url: string, runId: string) => (await route(url, runId, "screen")).waiting;
/** A primeira chamada de uma execucao lista as tools do navegador antes de entrar na fila. */
const untilWaiting = (url: string) => vi.waitFor(async () => expect(await waiting(url, "run-1")).toBe(true), { timeout: 30_000 });

interface State {
  state: string;
  token?: string;
  reason?: string;
}

/** A pagina da pessoa: o WebSocket da tela, com os pedidos de controle em texto. */
async function person(url: string) {
  const socket = new WebSocket(`${url.replace("http", "ws")}/v1/screen`, ["binary"], { headers: { authorization: `Bearer ${screenToken()}` } });
  sockets.push(socket);
  const states: State[] = [];
  socket.on("message", (data: Buffer, isBinary) => {
    if (!isBinary) states.push(JSON.parse(data.toString()) as State);
  });
  await new Promise<void>((resolve, reject) => {
    socket.on("open", () => resolve());
    socket.on("error", reject);
  });
  const say = (message: object) => socket.send(JSON.stringify(message));
  const until = (state: string) => vi.waitFor(() => expect(states.at(-1)?.state).toBe(state), { timeout: 20_000 });
  /** Pede o controle e espera te-lo. */
  const take = async () => {
    say({ type: "control.take" });
    await until("controlling");
    return states.at(-1)?.token as string;
  };
  const release = async () => {
    say({ type: "control.release" });
    await until("viewing");
  };
  return { socket, states, say, until, take, release };
}

/** Poe um texto no campo de senha da primeira pagina, como se a pessoa o tivesse digitado. */
async function typeInto(cdpEndpoint: string, value: string): Promise<void> {
  const targets = (await (await fetch(`${cdpEndpoint}/json/list`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[];
  const target = targets.find((candidate) => candidate.type === "page" && candidate.url === pageUrl);
  const socket = new WebSocket(target!.webSocketDebuggerUrl);
  await new Promise((resolve) => socket.on("open", resolve));
  const done = new Promise((resolve) => socket.once("message", resolve));
  socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: `document.getElementById('senha').value = ${JSON.stringify(value)}` } }));
  await done;
  socket.close();
}

async function journalText(folder: string): Promise<string> {
  const names = await readdir(folder, { recursive: true });
  return (await Promise.all(names.filter((name) => name.endsWith(".json")).map((name) => readFile(join(folder, name), "utf8")))).join("\n");
}

const buttonRef = (snapshot: string): string => /button "Entrar" \[ref=(\w+)\]/.exec(snapshot)?.[1] as string;

/** Abre a pagina e le a tela: devolve o ref do botao. */
async function readButton(url: string, runId: string): Promise<string> {
  await callTool(url, runId, "browser_navigate", { url: pageUrl });
  const snapshot = await callTool(url, runId, "browser_snapshot");
  return buttonRef(snapshot.text);
}

const title = async (url: string, runId: string) => (await callTool(url, runId, "browser_evaluate", { function: "() => document.title" })).text;

describe("a pessoa no controle", () => {
  it("as ferramentas da tela esperam sem falhar; arquivos e comandos seguem; devolver as solta", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { url } = await startBox(await startScreen());
    const me = await person(url);
    await me.take();

    const reading = callTool(url, "run-1", "browser_snapshot");
    await untilWaiting(url);
    const shell = await callTool(url, "run-1", "bash", { command: "echo segue" });
    const write = await callTool(url, "run-1", "write", { path: "a.txt", content: "oi" });

    expect(shell.text).toContain("segue");
    expect(write.isError).toBe(false);
    await me.release();
    expect((await reading).isError).toBe(false);
    expect(await waiting(url, "run-1")).toBe(false);
  });

  it("a acao que esperou nao clica com a leitura de antes: volta pedindo para ler de novo, e so depois de ler passa", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { url } = await startBox(await startScreen());
    const ref = await readButton(url, "run-1");
    const me = await person(url);
    await me.take();

    const click = callTool(url, "run-1", "browser_click", { element: "Entrar", target: ref });
    await untilWaiting(url);
    await me.release();

    const answer = await click;
    expect(answer).toEqual({ isError: true, text: STALE_SCREEN_MESSAGE });
    expect((await callTool(url, "run-1", "browser_click", { element: "Entrar", target: ref })).text).toBe(STALE_SCREEN_MESSAGE);
    expect(await title(url, "run-1")).not.toContain("clicado");

    const fresh = buttonRef((await callTool(url, "run-1", "browser_snapshot")).text);
    const again = await callTool(url, "run-1", "browser_click", { element: "Entrar", target: fresh });

    expect(again.isError, again.text).toBe(false);
    expect(await title(url, "run-1")).toContain("clicado");
  });

  it("a acao de depois da devolucao tambem precisa ler antes: a leitura que a execucao tinha ficou velha", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { url } = await startBox(await startScreen());
    const ref = await readButton(url, "run-1");
    const me = await person(url);
    await me.take();
    await me.release();

    const answer = await callTool(url, "run-1", "browser_click", { element: "Entrar", target: ref });

    expect(answer.text).toBe(STALE_SCREEN_MESSAGE);
  });

  it("devolver apaga as leituras que o agent-desktop guardou", { timeout: TEST_TIMEOUT_MS }, async () => {
    await mkdir(join(home, ".agent-desktop", "snapshots", "s1"), { recursive: true });
    await writeFile(join(home, ".agent-desktop", "latest_snapshot_id"), "s1");
    const { url } = await startBox(await startScreen());
    const me = await person(url);

    await me.take();
    await me.release();

    // A pagina sabe que devolveu antes de o box acabar de arrumar a volta (o agente so entra depois): com a maquina cheia a leitura
    // ainda esta la nesse instante.
    await vi.waitFor(async () => expect(await readdir(join(home, ".agent-desktop"))).toEqual([]), { timeout: 20_000 });
  });

  it("a chamada que esperou acontece uma vez so: a repeticao (o worker que reiniciou) pega o mesmo resultado", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { url } = await startBox(await startScreen());
    await callTool(url, "run-1", "browser_navigate", { url: pageUrl });
    const me = await person(url);
    await me.take();
    const call = () => callTool(url, "run-1", "browser_evaluate", { function: "() => { window.n = (window.n ?? 0) + 1; return window.n; }" }, "call-1");

    const first = call();
    await untilWaiting(url);
    const retry = call();
    await me.release();

    const results = await Promise.all([first, retry]);
    expect(results[1]).toEqual(results[0]);
    expect(await call()).toEqual(results[0]);
    const count = await callTool(url, "run-1", "browser_snapshot");
    expect(count.isError).toBe(false);
  });

  it("o box que reiniciou com a chamada ainda na fila nao a executa sobre a leitura velha", { timeout: TEST_TIMEOUT_MS }, async () => {
    const screen = await startScreen();
    const first = await startBox(screen);
    const me = await person(first.url);
    await me.take();
    void callTool(first.url, "run-1", "browser_navigate", { url: pageUrl }, "call-1").catch(() => undefined);
    await untilWaiting(first.url);
    // O box cai sem acabar a chamada: o novo, sobre o mesmo volume, so tem o diario.
    const second = new Box({ workspaceRoot: root, idleMs: 60_000, maxRuns: 4, browser: { executablePath: CHROMIUM }, env: { PATH: process.env.PATH, HOME: home }, screen });
    await second.init();

    const repeated = await second.callTool({ runId: "run-1", projectId: "proj-a", name: "browser_navigate", args: { url: pageUrl }, key: "run-1:call-1" });

    expect(repeated).toEqual({ content: [{ type: "text", text: STALE_SCREEN_MESSAGE }], isError: true });
    await second.close();
  });

  it("cancelar a execucao tira a chamada da espera e ela nao roda depois", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { url } = await startBox(await startScreen());
    const me = await person(url);
    await me.take();
    const call = callTool(url, "run-1", "browser_navigate", { url: pageUrl }, "call-1");
    await untilWaiting(url);

    await route(url, "run-1", "cancel", "POST");

    expect(await call).toEqual({ isError: true, text: CANCELLED_WHILE_WAITING_MESSAGE });
    expect(await waiting(url, "run-1")).toBe(false);
  });

  it("a acao do agente que esta no meio termina antes de o controle passar", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { url } = await startBox(await startScreen());
    await callTool(url, "run-1", "browser_navigate", { url: pageUrl });
    const me = await person(url);
    let finished = false;
    const slow = callTool(url, "run-1", "browser_evaluate", { function: "async () => { await new Promise((done) => setTimeout(done, 1500)); return 'fim'; }" }).then((result) => {
      finished = true;
      return result;
    });
    // A chamada ja esta rodando quando o pedido chega.
    await new Promise((resolve) => setTimeout(resolve, 500));

    me.say({ type: "control.take" });
    await me.until("waiting");
    await me.until("controlling");

    expect(finished).toBe(true);
    expect((await slow).text).toContain("fim");
  });

  it("assumir em outra aba tira o controle da primeira, e so a que o tem manda teclado", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { url } = await startBox(await startScreen());
    const first = await person(url);
    const second = await person(url);
    await first.take();
    const handshake = [Buffer.from("RFB 003.008\n"), Buffer.from([1]), Buffer.from([0])];
    for (const message of handshake) first.socket.send(message);
    for (const message of handshake) second.socket.send(message);
    const fromFirst = Buffer.from([4, 1, 0, 0, 0, 0, 0, 0x61]);
    const fromSecond = Buffer.from([4, 1, 0, 0, 0, 0, 0, 0x62]);

    second.say({ type: "control.take" });
    await second.until("controlling");
    await first.until("viewing");
    first.socket.send(fromFirst);
    second.socket.send(fromSecond);

    await vi.waitFor(() => expect(vnc.received().includes(fromSecond)).toBe(true));
    expect(vnc.received().includes(fromFirst)).toBe(false);
    expect(first.states.at(-1)?.reason).toBe("taken");
  });

  it("fechar a pagina sem devolver: o controle volta ao agente depois da tolerancia, e a tecla presa e solta", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { url } = await startBox(await startScreen(), { graceMs: 2000 });
    // A execucao ja esta de pe: a primeira chamada lista as tools do navegador, e isso demoraria mais que a tolerancia.
    await callTool(url, "run-1", "browser_snapshot");
    const me = await person(url);
    for (const message of [Buffer.from("RFB 003.008\n"), Buffer.from([1]), Buffer.from([0])]) me.socket.send(message);
    await me.take();
    const down = Buffer.from([4, 1, 0, 0, 0, 0, 0xff, 0xe1]);
    me.socket.send(down);
    await vi.waitFor(() => expect(vnc.received().includes(down)).toBe(true));
    const reading = callTool(url, "run-1", "browser_snapshot");

    me.socket.terminate();

    await vi.waitFor(() => expect(vnc.received().includes(Buffer.from([4, 0, 0, 0, 0, 0, 0xff, 0xe1]))).toBe(true));
    await untilWaiting(url);
    expect((await reading).isError).toBe(false);
  });

  it("a senha que ficou no campo nao chega ao agente, nem pelo arquivo que o navegador grava, nem ao diario", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { url } = await startBox(await startScreen());
    await callTool(url, "run-1", "browser_navigate", { url: pageUrl });
    const me = await person(url);
    await me.take();
    // O x11vnc e de mentira: o que a pessoa digitaria entra no campo por outro lado.
    const typed = 'S3nh@ç "a"';
    const cdp = screens.at(-1)!.cdpEndpoint;
    await typeInto(cdp, typed);
    await me.release();

    const read = await callTool(url, "run-1", "browser_snapshot", {}, "leitura");
    const asked = await callTool(url, "run-1", "browser_evaluate", { function: "() => document.getElementById('senha').value" });
    await writeFile(join(root, "proj-a", "saida.yml"), `textbox: ${JSON.stringify(typed)}`);
    const file = await callTool(url, "run-1", "read", { path: "saida.yml" });
    const journal = await journalText(join(root, ".box", "journal"));

    expect(read.text).toContain("Senha");
    for (const text of [read.text, asked.text, file.text, journal]) {
      expect(text).not.toContain("S3nh@");
    }
    expect(read.text).toContain("••••");
  });

  it("um pedido de controle mal formado fecha a conexao", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { url } = await startBox(await startScreen());
    const me = await person(url);
    const closed = new Promise<number>((resolve) => me.socket.on("close", resolve));

    me.say({ type: "control.outra" });

    expect(await closed).toBe(1008);
  });

  it("o que a pessoa digita nao fica em nada que o box grava", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { url } = await startBox(await startScreen());
    const log = vi.spyOn(console, "log");
    const warn = vi.spyOn(console, "warn");
    const me = await person(url);
    for (const message of [Buffer.from("RFB 003.008\n"), Buffer.from([1]), Buffer.from([0])]) me.socket.send(message);
    await me.take();
    const typed = Buffer.from([4, 1, 0, 0, 0, 0, 0, 0x7a]);
    me.socket.send(typed);
    await vi.waitFor(() => expect(vnc.received().includes(typed)).toBe(true));
    await me.release();

    expect([...log.mock.calls, ...warn.mock.calls].join(" ")).not.toMatch(/keysym|0x7a|122/);
    log.mockRestore();
    warn.mockRestore();
  });
});
