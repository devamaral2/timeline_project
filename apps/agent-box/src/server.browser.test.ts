import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdtemp, readFile, realpath, rm, stat } from "node:fs/promises";
import { createSocket } from "node:dgram";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Box } from "./box/box";
import { findChromium, processFamily, startTestGuard, type TestGuard } from "./browser/testing";
import { type AgentBox, createAgentBox } from "./server";
import { testAuth } from "./testing/auth-token";

/**
 * O navegador do coder (ticket #417, ADR 0050): o box embrulha o `@playwright/mcp` e expoe as tools dele (`browser_*`) no proprio
 * MCP, uma sessao de navegador por execucao com posse. Aqui o box e o servidor HTTP sao de verdade, sobre uma pasta temporaria,
 * com um Chromium de verdade: `AGENT_BOX_TEST_CHROMIUM`, o do sistema ou o que o `playwright install` deixou no cache.
 */

const TEST_TIMEOUT_MS = 60_000;

const CHROMIUM = findChromium();

let root: string;
let clock: { value: number };
const auth = testAuth({ now: () => clock.value });
let page: Server;
let pageUrl: string;
/** O filtro de saida de verdade sobre a internet de mentira: a pagina do teste mora em `pagina.test`. */
let guard: TestGuard;
const started: { box: Box; service: AgentBox }[] = [];

async function start(options: { idleMs?: number; chromiumArgs?: string[]; sandbox?: boolean; executablePath?: string | null } = {}): Promise<{ url: string; box: Box }> {
  const box = new Box({
    workspaceRoot: root,
    idleMs: options.idleMs ?? 30 * 60 * 1000,
    maxRuns: 4,
    now: () => clock.value,
    browser: {
      ...(options.executablePath === null ? {} : { executablePath: options.executablePath ?? CHROMIUM }),
      proxyUrl: guard.url,
      ...(options.chromiumArgs ? { chromiumArgs: options.chromiumArgs } : {}),
      ...(options.sandbox === undefined ? {} : { sandbox: options.sandbox }),
    },
  });
  await box.init();
  const service = createAgentBox({ box, authKeys: auth.keys, ownerUserId: "u-1", now: () => clock.value });
  const port = await service.listen();
  started.push({ box, service });
  return { url: `http://127.0.0.1:${port}`, box };
}

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "agent-box-browser-")));
  clock = { value: Date.UTC(2026, 11, 17, 12, 0, 0) };
  // A pagina local que o navegador abre: um `<h1>` e o cookie que ela mesma ve, para provar o isolamento entre execucoes.
  page = createServer((request, response) => {
    response.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><title>Pagina do teste</title><h1>Ola do box</h1><p id="c">${request.headers.cookie ?? ""}</p>`);
  });
  await new Promise<void>((resolve) => page.listen(0, "127.0.0.1", resolve));
  pageUrl = `http://pagina.test:${(page.address() as AddressInfo).port}/`;
  guard = await startTestGuard();
});

afterEach(async () => {
  for (const { box, service } of started.splice(0)) {
    await service.close();
    await box.close();
  }
  await new Promise<void>((resolve) => {
    page.close(() => resolve());
    page.closeAllConnections();
  });
  await guard.close();
  await rm(root, { recursive: true, force: true });
});

const token = (runId: string, projectId: string) => auth.token({ runId, projectId });

interface Outcome {
  isError: boolean;
  text: string;
  content: { type: string; text?: string; data?: string; mimeType?: string }[];
}

/** Um cliente MCP de verdade, como o worker o abre: uma conexao por chamada, com o Bearer da execucao. */
async function callTool(url: string, runId: string, projectId: string, name: string, args: Record<string, unknown> = {}): Promise<Outcome> {
  const client = new Client({ name: "teste", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token(runId, projectId)}` } } }));
  try {
    const result = (await client.callTool({ name, arguments: args })) as { content: Outcome["content"]; isError?: boolean };
    return { isError: result.isError === true, content: result.content, text: result.content.map((block) => block.text ?? "").join("") };
  } finally {
    await client.close();
  }
}

async function listTools(url: string, runId: string, projectId: string): Promise<string[]> {
  const client = new Client({ name: "teste", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token(runId, projectId)}` } } }));
  try {
    return (await client.listTools()).tools.map((tool) => tool.name);
  } finally {
    await client.close();
  }
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** O processo e todos os descendentes dele (o Chromium e seus filhos pendurados no `@playwright/mcp`). */
function familyOf(pid: number): number[] {
  const table = execFileSync("ps", ["-eo", "pid=,ppid="], { encoding: "utf8" })
    .trim()
    .split("\n")
    .map((line) => line.trim().split(/\s+/).map(Number) as [number, number]);
  const family = [pid];
  for (let index = 0; index < family.length; index += 1) {
    for (const [child, parent] of table) if (parent === family[index] && !family.includes(child)) family.push(child);
  }
  return family;
}

async function waitGone(pids: number[], timeoutMs = 10_000): Promise<number[]> {
  const limit = Date.now() + timeoutMs;
  let left = pids.filter(alive);
  while (left.length > 0 && Date.now() < limit) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    left = pids.filter(alive);
  }
  return left;
}

describe("as tools do navegador no MCP do box", () => {
  it("o tools/list traz as tools browser_* do Playwright MCP ao lado das sete do workspace, sem a que roda codigo solto", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { url } = await start();

    const names = await listTools(url, "run-1", "proj-a");

    expect(names).toEqual(expect.arrayContaining(["read", "write", "edit", "bash", "grep", "find", "ls", "browser_navigate", "browser_take_screenshot", "browser_snapshot", "browser_click"]));
    expect(names.filter((name) => name.startsWith("browser_")).length).toBeGreaterThan(10);
    expect(names).not.toContain("browser_run_code_unsafe");
  });

  it("o que o Playwright MCP declara obrigatorio mas tem valor padrao nao e obrigatorio para o modelo (o `scale` do print)", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { url } = await start();
    const client = new Client({ name: "teste", version: "1" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token("run-1", "proj-a")}` } } }));

    const { tools } = await client.listTools();
    await client.close();

    for (const tool of tools.filter((candidate) => candidate.name.startsWith("browser_"))) {
      const properties = (tool.inputSchema.properties ?? {}) as Record<string, { default?: unknown }>;
      for (const name of tool.inputSchema.required ?? []) expect("default" in (properties[name] ?? {}), `${tool.name}.${name}`).toBe(false);
    }
  });

  it("abre uma pagina local, tira o print na pasta do projeto e o `read` do box o devolve como imagem", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { url } = await start();

    const opened = await callTool(url, "run-1", "proj-a", "browser_navigate", { url: pageUrl });
    expect(opened.isError).toBe(false);
    expect(opened.text).toContain(pageUrl);
    const shot = await callTool(url, "run-1", "proj-a", "browser_take_screenshot", {});
    expect(shot.isError).toBe(false);
    const saved = /\((\.browser\/page-[^)]+\.png)\)/.exec(shot.text)?.[1];
    expect(saved, shot.text).toBeDefined();
    expect((await stat(join(root, "proj-a", saved as string))).size).toBeGreaterThan(100);

    const seen = await callTool(url, "run-1", "proj-a", "read", { path: saved });

    expect(seen.isError).toBe(false);
    const image = seen.content.find((block) => block.type === "image");
    expect(image?.mimeType).toBe("image/png");
    expect(Buffer.from(image?.data ?? "", "base64").subarray(1, 4).toString()).toBe("PNG");
  });

  it("o snapshot da pagina diz o que ela mostra", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { url } = await start();
    await callTool(url, "run-1", "proj-a", "browser_navigate", { url: pageUrl });

    const snapshot = await callTool(url, "run-1", "proj-a", "browser_snapshot", {});

    expect(snapshot.isError).toBe(false);
    const file = /\((\.browser\/[^)]+\.yml)\)/.exec(snapshot.text)?.[1];
    const body = file ? await readFile(join(root, "proj-a", file), "utf8") : snapshot.text;
    expect(body).toContain("Ola do box");
  });

  it("file:// e o que sai da pasta do projeto ficam bloqueados", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { url } = await start();

    const blocked = await callTool(url, "run-1", "proj-a", "browser_navigate", { url: "file:///etc/hostname" });

    expect(blocked.text).toMatch(/blocked/i);
  });
});

describe("uma execucao nunca ve o navegador de outra", () => {
  it("dois projetos nao compartilham cookies nem abas", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { url } = await start();
    await callTool(url, "run-1", "proj-a", "browser_navigate", { url: pageUrl });
    await callTool(url, "run-1", "proj-a", "browser_evaluate", { function: "() => { document.cookie = 'segredo=do-a'; return document.cookie; }" });
    await callTool(url, "run-2", "proj-b", "browser_navigate", { url: pageUrl });

    const seenByA = await callTool(url, "run-1", "proj-a", "browser_evaluate", { function: "() => document.cookie" });
    const seenByB = await callTool(url, "run-2", "proj-b", "browser_evaluate", { function: "() => document.cookie" });
    const tabsOfB = await callTool(url, "run-2", "proj-b", "browser_tabs", { action: "list" });

    expect(seenByA.text).toContain("segredo=do-a");
    expect(seenByB.text).not.toContain("segredo");
    expect(tabsOfB.text).not.toContain("proj-a");
    // Cada um escreve na pasta do proprio projeto.
    await callTool(url, "run-1", "proj-a", "browser_take_screenshot", {});
    expect(readdirSync(join(root, "proj-a", ".browser")).some((name) => name.endsWith(".png"))).toBe(true);
    expect(existsSync(join(root, "proj-b", ".browser")) ? readdirSync(join(root, "proj-b", ".browser")).some((name) => name.endsWith(".png")) : false).toBe(false);
  });

  it("o mesmo projeto, numa execucao nova, abre um navegador novo, sem o cookie da anterior", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { url } = await start();
    await callTool(url, "run-1", "proj-a", "browser_navigate", { url: pageUrl });
    await callTool(url, "run-1", "proj-a", "browser_evaluate", { function: "() => { document.cookie = 'velho=1'; return document.cookie; }" });
    await fetch(`${url}/v1/runs/self/release`, { method: "POST", headers: { authorization: `Bearer ${token("run-1", "proj-a")}` } });

    await callTool(url, "run-2", "proj-a", "browser_navigate", { url: pageUrl });
    const cookies = await callTool(url, "run-2", "proj-a", "browser_evaluate", { function: "() => document.cookie" });

    expect(cookies.text).not.toContain("velho");
  });
});

describe("o ciclo de vida do processo do navegador", () => {
  it("so sobe na primeira chamada de uma tool do navegador", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { url, box } = await start();

    await callTool(url, "run-1", "proj-a", "ls", {});
    expect(box.browserPid("run-1")).toBeUndefined();
    await callTool(url, "run-1", "proj-a", "browser_navigate", { url: pageUrl });

    expect(box.browserPid("run-1")).toBeTypeOf("number");
  });

  it("release mata o navegador, o Chromium e os filhos dele", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { url, box } = await start();
    await callTool(url, "run-1", "proj-a", "browser_navigate", { url: pageUrl });
    const pid = box.browserPid("run-1") as number;
    const family = familyOf(pid);
    expect(family.length).toBeGreaterThan(1);

    const response = await fetch(`${url}/v1/runs/self/release`, { method: "POST", headers: { authorization: `Bearer ${token("run-1", "proj-a")}` } });

    expect(response.status).toBe(200);
    expect(await waitGone(family)).toEqual([]);
    expect(box.browserPid("run-1")).toBeUndefined();
  });

  it("cancel mata o navegador", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { url, box } = await start();
    await callTool(url, "run-1", "proj-a", "browser_navigate", { url: pageUrl });
    const family = familyOf(box.browserPid("run-1") as number);

    await fetch(`${url}/v1/runs/self/cancel`, { method: "POST", headers: { authorization: `Bearer ${token("run-1", "proj-a")}` } });

    expect(await waitGone(family)).toEqual([]);
  });

  it("a posse que vence parada leva o navegador junto, e a que ainda vale o deixa", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { url, box } = await start({ idleMs: 60_000 });
    await callTool(url, "run-1", "proj-a", "browser_navigate", { url: pageUrl });
    const family = familyOf(box.browserPid("run-1") as number);

    clock.value += 30_000;
    await box.sweepRuns();
    expect(box.browserPid("run-1")).toBeTypeOf("number");
    clock.value += 31_000;
    await box.sweepRuns();

    expect(box.browserPid("run-1")).toBeUndefined();
    expect(await waitGone(family)).toEqual([]);
  });

  it("o desligamento do box mata todos os navegadores", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { url, box } = await start();
    await callTool(url, "run-1", "proj-a", "browser_navigate", { url: pageUrl });
    await callTool(url, "run-2", "proj-b", "browser_navigate", { url: pageUrl });
    const family = [...familyOf(box.browserPid("run-1") as number), ...familyOf(box.browserPid("run-2") as number)];

    await box.close();

    expect(await waitGone(family)).toEqual([]);
  });
});

describe("o navegador nao abre o que e interno", () => {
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
    secret.on("upgrade", (request, socket) => {
      hits.push(request.url ?? "");
      socket.destroy();
    });
    await new Promise<void>((resolve) => secret.listen(0, "127.0.0.1", resolve));
    secretPort = (secret.address() as AddressInfo).port;
  });

  afterEach(async () => {
    secret.closeAllConnections();
    await new Promise<void>((resolve) => secret.close(() => resolve()));
  });

  const navigate = (url: string, target: string) => callTool(url, "run-1", "proj-a", "browser_navigate", { url: target });

  it("navegar para o loopback, o link-local, o metadata ou um nome que resolve para dentro e recusado", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { url } = await start();
    const targets = [`http://127.0.0.1:${secretPort}/literal`, `http://localhost:${secretPort}/nome`, `http://[::1]:${secretPort}/v6`, "http://169.254.169.254/latest/meta-data/", "http://interno.test/"];

    for (const target of targets) {
      const seen = await navigate(url, target);

      expect(seen.text, target).not.toContain("segredo interno");
    }

    expect(hits).toEqual([]);
    expect(guard.refused).toEqual(expect.arrayContaining(["127.0.0.1", "localhost", "::1", "169.254.169.254", "interno.test"]));
  });

  it("um redirecionamento de uma pagina publica para dentro e recusado", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { url } = await start();
    page.removeAllListeners("request");
    page.on("request", (_request, response) => response.writeHead(302, { location: `http://127.0.0.1:${secretPort}/redirecionado` }).end());

    await navigate(url, pageUrl);

    expect(hits).toEqual([]);
    expect(guard.refused).toContain("127.0.0.1");
  });

  it("o que uma pagina publica carrega (imagem, fetch, WebSocket) de um endereco interno nao chega", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { url } = await start();
    await navigate(url, pageUrl);

    await callTool(url, "run-1", "proj-a", "browser_evaluate", {
      function: `async () => {
        const inside = "127.0.0.1:${secretPort}";
        await new Promise((done) => { const image = new Image(); image.onload = image.onerror = done; image.src = "http://" + inside + "/imagem"; });
        await fetch("http://" + inside + "/fetch", { mode: "no-cors" }).catch(() => undefined);
        await new Promise((done) => { const socket = new WebSocket("ws://" + inside + "/socket"); socket.onopen = socket.onerror = socket.onclose = done; });
        return "feito";
      }`,
    });

    expect(hits).toEqual([]);
    expect(guard.refused.filter((host) => host === "127.0.0.1").length).toBeGreaterThanOrEqual(3);
  });

  it("WebRTC e WebTransport, que falam UDP, nao alcancam o loopback por fora do filtro", { timeout: TEST_TIMEOUT_MS }, async () => {
    // O WebTransport so existe em origem segura: a flag trata a pagina de teste como uma (uma pagina publica `https` seria).
    const { url } = await start({ chromiumArgs: [`--unsafely-treat-insecure-origin-as-secure=${pageUrl}`] });
    const datagrams: string[] = [];
    const udp = createSocket("udp4");
    udp.on("message", (message) => datagrams.push(message.subarray(0, 4).toString("hex")));
    await new Promise<void>((resolve) => udp.bind(0, "127.0.0.1", resolve));
    const udpPort = udp.address().port;
    try {
      await navigate(url, pageUrl);
      const tried = await callTool(url, "run-1", "proj-a", "browser_evaluate", {
        function: `async () => {
          const connection = new RTCPeerConnection({ iceServers: [{ urls: "stun:127.0.0.1:${udpPort}" }] });
          connection.createDataChannel("x");
          await connection.setLocalDescription(await connection.createOffer());
          await new Promise((done) => setTimeout(done, 1500));
          if (typeof WebTransport === "function") await Promise.race([new WebTransport("https://127.0.0.1:${udpPort}/").ready.catch(() => undefined), new Promise((done) => setTimeout(done, 1500))]);
          return "WebTransport:" + typeof WebTransport;
        }`,
      });

      expect(tried.text).toContain("WebTransport:function");
      expect(datagrams).toEqual([]);
    } finally {
      udp.close();
    }
  });

  it("sem um filtro de quem o criou, o box usa o dele: o loopback continua recusado", { timeout: TEST_TIMEOUT_MS }, async () => {
    const box = new Box({ workspaceRoot: root, idleMs: 60_000, maxRuns: 4, browser: { executablePath: CHROMIUM } });
    await box.init();
    const service = createAgentBox({ box, authKeys: auth.keys, ownerUserId: "u-1", now: () => clock.value });
    started.push({ box, service });

    await navigate(`http://127.0.0.1:${await service.listen()}`, `http://127.0.0.1:${secretPort}/padrao`);

    expect(hits).toEqual([]);
  });
});

describe("a protecao do proprio Chromium (o sandbox)", () => {
  /** Os processos do Chromium que o Playwright MCP da execucao abriu, depois de uma pagina carregada. */
  async function chromiumOf(options: Parameters<typeof start>[0]) {
    const { url, box } = await start(options);
    const opened = await callTool(url, "run-1", "proj-a", "browser_navigate", { url: pageUrl });
    expect(opened.isError, opened.text).toBe(false);
    const family = processFamily(box.browserPid("run-1") as number).slice(1);
    const renderers = family.filter((entry) => entry.cmdline.includes("--type=renderer"));
    expect(renderers.length, family.map((entry) => entry.cmdline.slice(0, 80)).join("\n")).toBeGreaterThan(0);
    return { family, renderers };
  }

  it("ligada por padrao: nada leva --no-sandbox e o renderer fica preso (outro espaco de PIDs e seccomp)", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { family, renderers } = await chromiumOf({});

    expect(family.filter((entry) => entry.cmdline.includes("--no-sandbox"))).toEqual([]);
    expect(renderers.every((entry) => entry.sandboxed)).toBe(true);
  });

  it("ligada tambem sem AGENT_BOX_CHROMIUM_PATH, com o navegador que o Playwright MCP acha sozinho", { timeout: TEST_TIMEOUT_MS }, async (context) => {
    // Sem caminho o Playwright MCP procura o Chrome instalado; numa maquina sem ele nao ha o que provar aqui.
    if (!existsSync("/opt/google/chrome/chrome")) context.skip();
    const { family, renderers } = await chromiumOf({ executablePath: null });

    expect(family.filter((entry) => entry.cmdline.includes("--no-sandbox"))).toEqual([]);
    expect(renderers.every((entry) => entry.sandboxed)).toBe(true);
  });

  it("desligada (o box no conteiner, onde ela nao sobe), o Chromium leva --no-sandbox", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { family, renderers } = await chromiumOf({ sandbox: false });

    expect(family.some((entry) => entry.cmdline.includes("--no-sandbox"))).toBe(true);
    expect(renderers.some((entry) => entry.sandboxed)).toBe(false);
  });
});

describe("a versao do navegador", () => {
  it("o @playwright/mcp esta fixado numa versao exata no package.json do box", () => {
    const manifest = JSON.parse(readFileSync(join(__dirname, "..", "package.json"), "utf8")) as { dependencies: Record<string, string> };

    expect(manifest.dependencies["@playwright/mcp"]).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
