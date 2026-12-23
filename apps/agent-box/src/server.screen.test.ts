import { readdirSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { type AddressInfo, createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Box } from "./box/box";
import { commandLine, findChromium, processFamily, startTestGuard, type TestGuard } from "./browser/testing";
import { ComputerScreen } from "./screen/computer";
import { type AgentBox, createAgentBox } from "./server";
import { testAuth } from "./testing/auth-token";

/**
 * O box com tela (ADR 0065): um Chromium so, sempre aberto, que as tools `browser_*` dirigem, e uma posse da tela. O Chromium e o MCP
 * sao de verdade; o servidor grafico e o gerenciador de janelas sao de mentira (o host de teste nao tem Xvfb, e o navegador sobe em
 * `--headless=new`). A tela de verdade e provada dentro da imagem, por `scripts/smoke-image.mjs`.
 */

const TEST_TIMEOUT_MS = 90_000;
const CHROMIUM = findChromium();

let base: string;
let root: string;
let home: string;
let clock: { value: number };
const auth = testAuth({ now: () => clock.value });
let page: Server;
let pageUrl: string;
/** O filtro de saida de verdade sobre a internet de mentira: a pagina do teste mora em `pagina.test`. */
let guard: TestGuard;
let xvfb: string;
let openbox: string;
let dbus: string;
const screens: ComputerScreen[] = [];
const services: { box: Box; service: AgentBox }[] = [];

const freePort = () =>
  new Promise<number>((resolve) => {
    const server = createNetServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });

/** Um programa de mentira, em shell. */
async function program(name: string, script: string): Promise<string> {
  const path = join(base, name);
  await writeFile(path, `#!/bin/sh\n${script}\n`);
  await chmod(path, 0o755);
  return path;
}

async function startScreen(env: Record<string, string> = {}, options: { sandbox?: boolean } = {}): Promise<ComputerScreen> {
  const screen = new ComputerScreen({
    env: { PATH: process.env.PATH, HOME: home, ...env },
    chromiumPath: CHROMIUM,
    proxyUrl: guard.url,
    ...options,
    xvfbPath: xvfb,
    openboxPath: openbox,
    dbusPath: dbus,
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

async function startBox(screen: ComputerScreen, options: { idleMs?: number } = {}): Promise<{ url: string; box: Box }> {
  const box = new Box({
    workspaceRoot: root,
    idleMs: options.idleMs ?? 30 * 60 * 1000,
    maxRuns: 4,
    now: () => clock.value,
    browser: { executablePath: CHROMIUM },
    screen,
  });
  await box.init();
  const service = createAgentBox({ box, authKeys: auth.keys, ownerUserId: "u-1", now: () => clock.value });
  const port = await service.listen();
  services.push({ box, service });
  return { url: `http://127.0.0.1:${port}`, box };
}

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "agent-box-screen-")));
  root = join(base, "workspace");
  home = join(root, ".home");
  await mkdir(root);
  clock = { value: Date.UTC(2026, 11, 21, 12, 0, 0) };
  xvfb = await program("Xvfb", `mkdir -p '${join(base, "tmp", ".X11-unix")}' && : > '${join(base, "tmp", ".X11-unix", "X99")}'\nexec sleep 1000`);
  dbus = await program("dbus-daemon", `mkdir -p '${join(base, "tmp", "agent-box-screen")}' && : > '${join(base, "tmp", "agent-box-screen", "bus")}'\nexec sleep 1000`);
  openbox = await program("openbox", `env > '${join(base, "openbox.env")}'\nexec sleep 1000`);
  page = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><title>Pagina do teste</title><h1>Ola do computador</h1>");
  });
  await new Promise<void>((resolve) => page.listen(0, "127.0.0.1", resolve));
  pageUrl = `http://pagina.test:${(page.address() as AddressInfo).port}/`;
  guard = await startTestGuard();
});

afterEach(async () => {
  for (const { box, service } of services.splice(0)) {
    await service.close();
    await box.close();
  }
  for (const screen of screens.splice(0)) await screen.stop();
  await new Promise<void>((resolve) => {
    page.close(() => resolve());
    page.closeAllConnections();
  });
  await guard.close();
  await rm(base, { recursive: true, force: true });
});

const token = (runId: string, projectId: string) => auth.token({ runId, projectId });

async function callTool(url: string, runId: string, projectId: string, name: string, args: Record<string, unknown> = {}): Promise<{ isError: boolean; text: string }> {
  const client = new Client({ name: "teste", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token(runId, projectId)}` } } }));
  try {
    const result = (await client.callTool({ name, arguments: args })) as { content: { text?: string }[]; isError?: boolean };
    return { isError: result.isError === true, text: result.content.map((block) => block.text ?? "").join("") };
  } finally {
    await client.close();
  }
}

const control = (url: string, action: "release" | "cancel", runId: string, projectId: string) =>
  fetch(`${url}/v1/runs/self/${action}`, { method: "POST", headers: { authorization: `Bearer ${token(runId, projectId)}` } });

/** O endereco de depuracao do navegador no ar: muda se o Chromium for outro. */
const browserId = async (screen: ComputerScreen): Promise<string> => ((await (await fetch(`${screen.cdpEndpoint}/json/version`)).json()) as { webSocketDebuggerUrl: string }).webSocketDebuggerUrl;

const cookies = (url: string, runId: string, projectId: string) => callTool(url, runId, projectId, "browser_evaluate", { function: "() => document.cookie" });

const login = async (url: string, runId: string, projectId: string): Promise<void> => {
  await callTool(url, runId, projectId, "browser_navigate", { url: pageUrl });
  const done = await callTool(url, runId, projectId, "browser_evaluate", { function: "() => { document.cookie = 'login=ana; max-age=3600'; return document.cookie; }" });
  expect(done.isError, done.text).toBe(false);
};

describe("um navegador so, o da tela", () => {
  it("a execucao seguinte encontra o mesmo navegador, a mesma pagina e o mesmo perfil; release e cancel nao o fecham", { timeout: TEST_TIMEOUT_MS }, async () => {
    const screen = await startScreen();
    const { url } = await startBox(screen);
    await login(url, "run-1", "proj-a");
    const first = await browserId(screen);

    await control(url, "release", "run-1", "proj-a");
    const seen = await cookies(url, "run-2", "proj-b");

    expect(seen.text).toContain("login=ana");
    await control(url, "cancel", "run-2", "proj-b");
    expect(await browserId(screen)).toBe(first);
  });

  it("o print fica na pasta do projeto da execucao, como antes", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { url } = await startBox(await startScreen());
    await callTool(url, "run-1", "proj-a", "browser_navigate", { url: pageUrl });

    const shot = await callTool(url, "run-1", "proj-a", "browser_take_screenshot");

    const saved = /\((\.browser\/page-[^)]+\.png)\)/.exec(shot.text)?.[1];
    expect(saved, shot.text).toBeDefined();
    expect((await readFile(join(root, "proj-a", saved as string))).subarray(1, 4).toString()).toBe("PNG");
  });

  it("fechado o navegador, ele volta sozinho, e a chamada seguinte funciona", { timeout: TEST_TIMEOUT_MS }, async () => {
    const screen = await startScreen();
    const { url } = await startBox(screen);
    await login(url, "run-1", "proj-a");
    const first = await browserId(screen);
    const version = (await (await fetch(`${screen.cdpEndpoint}/json/version`)).json()) as { webSocketDebuggerUrl: string };
    const socket = new WebSocket(version.webSocketDebuggerUrl);
    await new Promise((resolve) => socket.addEventListener("open", resolve));
    socket.send(JSON.stringify({ id: 1, method: "Browser.close" }));
    await expect.poll(() => browserId(screen).then((id) => id !== first, () => false), { timeout: 15_000 }).toBe(true);

    const again = await callTool(url, "run-1", "proj-a", "browser_navigate", { url: pageUrl });

    expect(again.isError, again.text).toBe(false);
    expect((await cookies(url, "run-1", "proj-a")).text).toContain("login=ana");
  });

  it("o login continua quando a sessao grafica e outra sobre a mesma pasta pessoal (o conteiner trocado)", { timeout: TEST_TIMEOUT_MS }, async () => {
    const before = await startScreen();
    const first = await startBox(before);
    await login(first.url, "run-1", "proj-a");
    await control(first.url, "release", "run-1", "proj-a");
    await before.stop();
    // Uma trava de outra maquina, como a que um conteiner anterior deixa: o Chromium recusaria o perfil.
    await rm(join(home, ".config", "chromium-computador", "SingletonLock"), { force: true });
    await import("node:fs/promises").then(({ symlink }) => symlink("outro-conteiner-42", join(home, ".config", "chromium-computador", "SingletonLock")));

    const second = await startBox(await startScreen());
    await callTool(second.url, "run-2", "proj-a", "browser_navigate", { url: pageUrl });

    expect((await cookies(second.url, "run-2", "proj-a")).text).toContain("login=ana");
  });
});

describe("a posse da tela", () => {
  it("uma execucao por vez usa a tela; a outra recebe o motivo, e os arquivos e comandos dela seguem", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { url } = await startBox(await startScreen());
    await callTool(url, "run-1", "proj-a", "browser_navigate", { url: pageUrl });

    const refused = await callTool(url, "run-2", "proj-b", "browser_navigate", { url: pageUrl });
    const shell = await callTool(url, "run-2", "proj-b", "bash", { command: "echo segue" });

    expect(refused.isError).toBe(true);
    expect(refused.text).toMatch(/tela.*run-1/);
    expect(shell.text).toContain("segue");
  });

  it.each(["release", "cancel"] as const)("%s libera a tela", { timeout: TEST_TIMEOUT_MS }, async (action) => {
    const { url } = await startBox(await startScreen());
    await callTool(url, "run-1", "proj-a", "browser_navigate", { url: pageUrl });

    await control(url, action, "run-1", "proj-a");

    expect((await callTool(url, "run-2", "proj-b", "browser_snapshot")).isError).toBe(false);
  });

  it("a posse vence parada, e a tela passa a outra execucao", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { url, box } = await startBox(await startScreen(), { idleMs: 60_000 });
    await callTool(url, "run-1", "proj-a", "browser_navigate", { url: pageUrl });

    clock.value += 61_000;
    await box.sweepRuns();

    expect(box.browserPid("run-1")).toBeUndefined();
    expect((await callTool(url, "run-2", "proj-b", "browser_snapshot")).isError).toBe(false);
  });

  it("a chamada recusada pela posse nao fica no diario: repetida depois que a tela libera, ela roda", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { url, box } = await startBox(await startScreen());
    await callTool(url, "run-1", "proj-a", "browser_navigate", { url: pageUrl });
    const repeat = () => box.callTool({ runId: "run-2", projectId: "proj-b", name: "browser_snapshot", args: {}, key: "run-2:call-1" });
    expect((await repeat()).isError).toBe(true);

    await control(url, "release", "run-1", "proj-a");

    expect((await repeat()).isError).toBeUndefined();
  });
});

describe("a sessao grafica", () => {
  it("os processos da tela nao recebem o segredo do box, e recebem a tela deles", { timeout: TEST_TIMEOUT_MS }, async () => {
    const screen = await startScreen({ OP_SERVICE_ACCOUNT_TOKEN: "segredo-do-1password", AGENT_BOX_OWNER_USER_ID: "u-1" });
    await screen.ready(AbortSignal.timeout(20_000));

    const env = await readFile(join(base, "openbox.env"), "utf8");

    expect(env).toContain("DISPLAY=:99");
    expect(env).toContain(`HOME=${home}`);
    expect(env).not.toContain("segredo-do-1password");
    expect(env).not.toContain("OP_SERVICE_ACCOUNT_TOKEN");
    expect(env).not.toContain("AGENT_BOX_");
  });

  it("o /health diz quando a tela esta pronta", { timeout: TEST_TIMEOUT_MS }, async () => {
    const screen = await startScreen();
    const { url } = await startBox(screen);
    await screen.ready(AbortSignal.timeout(20_000));

    expect(await (await fetch(`${url}/health`)).json()).toEqual({ ok: true, screen: "ready" });
  });

  it("o texto das tools diz ao modelo que o navegador e o da tela da pessoa", async () => {
    const { box } = await startBox(await startScreen());

    expect(box.instructions).toMatch(/person's computer/);
    expect(box.instructions).not.toMatch(/headless/);
  });
});

describe("o navegador da tela nao abre o que e interno", () => {
  /** Um servico que so o computador alcanca (no loopback): o que chega a ele, o navegador deixou passar. */
  let secret: Server;
  let secretPort: number;
  const hits: string[] = [];

  beforeEach(async () => {
    hits.length = 0;
    secret = createServer((request, response) => {
      hits.push(request.url ?? "");
      response.writeHead(200, { "content-type": "text/html", "access-control-allow-origin": "*" }).end("segredo interno");
    });
    await new Promise<void>((resolve) => secret.listen(0, "127.0.0.1", resolve));
    secretPort = (secret.address() as AddressInfo).port;
  });

  afterEach(async () => {
    secret.closeAllConnections();
    await new Promise<void>((resolve) => secret.close(() => resolve()));
  });

  it("navegar, redirecionar ou carregar do loopback e do metadata e recusado", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { url } = await startBox(await startScreen());
    for (const target of [`http://127.0.0.1:${secretPort}/literal`, `http://localhost:${secretPort}/nome`, "http://169.254.169.254/latest/meta-data/", "http://interno.test/"]) {
      await callTool(url, "run-1", "proj-a", "browser_navigate", { url: target });
    }
    page.removeAllListeners("request");
    page.on("request", (request, response) => {
      if (request.url === "/desvio") return response.writeHead(302, { location: `http://127.0.0.1:${secretPort}/redirecionado` }).end();
      response.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><img src="http://127.0.0.1:${secretPort}/imagem">`);
    });
    await callTool(url, "run-1", "proj-a", "browser_navigate", { url: `${pageUrl}desvio` });
    await callTool(url, "run-1", "proj-a", "browser_navigate", { url: pageUrl });
    await callTool(url, "run-1", "proj-a", "browser_evaluate", { function: `async () => { await fetch("http://127.0.0.1:${secretPort}/fetch", { mode: "no-cors" }).catch(() => undefined); return "feito"; }` });

    expect(hits).toEqual([]);
    expect(guard.refused).toEqual(expect.arrayContaining(["127.0.0.1", "localhost", "169.254.169.254", "interno.test"]));
  });

  it("a porta de depuracao do proprio navegador, no loopback, nao e alcancada por uma pagina", { timeout: TEST_TIMEOUT_MS }, async () => {
    const screen = await startScreen();
    const { url } = await startBox(screen);
    const cdpPort = new URL(screen.cdpEndpoint).port;

    const navigated = await callTool(url, "run-1", "proj-a", "browser_navigate", { url: `${screen.cdpEndpoint}/json/version` });
    await callTool(url, "run-1", "proj-a", "browser_navigate", { url: pageUrl });
    const fetched = await callTool(url, "run-1", "proj-a", "browser_evaluate", {
      function: `() => fetch("http://127.0.0.1:${cdpPort}/json/version").then((r) => r.text(), (error) => "falhou: " + error.message)`,
    });

    expect(navigated.text).not.toContain("webSocketDebuggerUrl");
    expect(fetched.text).not.toContain("webSocketDebuggerUrl");
    expect(guard.refused).toContain("127.0.0.1");
  });
});

describe("a protecao do proprio Chromium na tela", () => {
  /** O Chromium da tela: o processo principal (o do perfil) e o que desce dele. */
  async function screenChromium(sandbox: boolean | undefined) {
    const screen = await startScreen({}, sandbox === undefined ? {} : { sandbox });
    const { url } = await startBox(screen);
    const opened = await callTool(url, "run-1", "proj-a", "browser_navigate", { url: pageUrl });
    expect(opened.isError, opened.text).toBe(false);
    const profile = join(home, ".config", "chromium-computador");
    const main = readdirSync("/proc")
      .filter((name) => /^\d+$/.test(name))
      .map(Number)
      .find((pid) => {
        const cmdline = commandLine(pid);
        return cmdline.includes(`--user-data-dir=${profile}`) && !cmdline.includes("--type=");
      });
    expect(main, "o processo do Chromium da tela").toBeDefined();
    const family = processFamily(main as number);
    const renderers = family.filter((entry) => entry.cmdline.includes("--type=renderer"));
    expect(renderers.length).toBeGreaterThan(0);
    return { family, renderers };
  }

  it("ligada por padrao: sem --no-sandbox, e o renderer fica preso", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { family, renderers } = await screenChromium(undefined);

    expect(family.filter((entry) => entry.cmdline.includes("--no-sandbox"))).toEqual([]);
    expect(renderers.every((entry) => entry.sandboxed)).toBe(true);
  });

  it("no box do conteiner, onde ela nao sobe, o Chromium da tela leva --no-sandbox", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { family, renderers } = await screenChromium(false);

    expect(family[0]?.cmdline).toContain("--no-sandbox");
    expect(renderers.some((entry) => entry.sandboxed)).toBe(false);
  });
});
