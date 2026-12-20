import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdtemp, readFile, realpath, rm, stat } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { signRunToken } from "@repo/runtime/run-token";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Box } from "./box/box";
import { type AgentBox, createAgentBox } from "./server";

/**
 * O navegador do coder (ticket #417, ADR 0050): o box embrulha o `@playwright/mcp` e expoe as tools dele (`browser_*`) no proprio
 * MCP, uma sessao de navegador por execucao com posse. Aqui o box e o servidor HTTP sao de verdade, sobre uma pasta temporaria,
 * com um Chromium de verdade: `AGENT_BOX_TEST_CHROMIUM`, o do sistema ou o que o `playwright install` deixou no cache.
 */

const SECRET = "s".repeat(40);
const TEST_TIMEOUT_MS = 60_000;

function findChromium(): string {
  const candidates = [process.env.AGENT_BOX_TEST_CHROMIUM, "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome"];
  const cache = join(homedir(), ".cache", "ms-playwright");
  if (existsSync(cache)) {
    for (const folder of readdirSync(cache).filter((name) => /^chromium-\d+$/.test(name))) {
      for (const arch of ["chrome-linux64", "chrome-linux"]) candidates.push(join(cache, folder, arch, "chrome"));
    }
  }
  const found = candidates.find((path) => path !== undefined && existsSync(path));
  if (!found) throw new Error("Nenhum Chromium para o teste do navegador: instale o do sistema, defina AGENT_BOX_TEST_CHROMIUM ou rode `pnpm exec playwright install chromium`.");
  return found;
}
const CHROMIUM = findChromium();

let root: string;
let clock: { value: number };
let page: Server;
let pageUrl: string;
const started: { box: Box; service: AgentBox }[] = [];

async function start(options: { idleMs?: number } = {}): Promise<{ url: string; box: Box }> {
  const box = new Box({
    workspaceRoot: root,
    idleMs: options.idleMs ?? 30 * 60 * 1000,
    maxRuns: 4,
    now: () => clock.value,
    browser: { executablePath: CHROMIUM },
  });
  await box.init();
  const service = createAgentBox({ box, tokenSecret: SECRET, ownerUserId: "u-1", now: () => clock.value });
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
  pageUrl = `http://127.0.0.1:${(page.address() as AddressInfo).port}/`;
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
  await rm(root, { recursive: true, force: true });
});

const token = (runId: string, projectId: string) => signRunToken({ secret: SECRET, userId: "u-1", runId, projectId, role: "coder", ttlMs: 3600_000, now: clock.value });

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
    await box.sweepBrowsers();
    expect(box.browserPid("run-1")).toBeTypeOf("number");
    clock.value += 31_000;
    await box.sweepBrowsers();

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

describe("a versao do navegador", () => {
  it("o @playwright/mcp esta fixado numa versao exata no package.json do box", () => {
    const manifest = JSON.parse(readFileSync(join(__dirname, "..", "package.json"), "utf8")) as { dependencies: Record<string, string> };

    expect(manifest.dependencies["@playwright/mcp"]).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
