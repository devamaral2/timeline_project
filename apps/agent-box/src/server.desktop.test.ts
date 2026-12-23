import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Box, type BoxOptions } from "./box/box";
import { findChromium } from "./browser/testing";
import type { BoxScreen } from "./screen/computer";
import { type AgentBox, createAgentBox } from "./server";
import { testAuth } from "./testing/auth-token";

/**
 * As ferramentas `desktop_*` (ticket #440, ADR 0065): o `agent-desktop mcp` da versao fixada, por execucao, sob a posse da tela. A
 * lista vem do binario de verdade (nao precisa de tela); o que depende de tela usa um `agent-desktop` de mentira, um MCP por stdio que
 * anota o que recebeu. A tela de verdade e provada dentro da imagem, por `scripts/smoke-image.mjs`.
 */

const TEST_TIMEOUT_MS = 60_000;
/** Os demais testes sobem o box e o `agent-desktop` de mentira (processos de verdade): com a CPU disputada passam dos 5 s padrao. */
const BOX_TEST_TIMEOUT_MS = 30_000;
/** A lista fechada: observar e agir. */
const DESKTOP_TOOLS = [
  "desktop_click",
  "desktop_close_app",
  "desktop_double_click",
  "desktop_drag",
  "desktop_find",
  "desktop_focus_window",
  "desktop_get",
  "desktop_hover",
  "desktop_launch",
  "desktop_list_apps",
  "desktop_list_windows",
  "desktop_mouse_click",
  "desktop_press",
  "desktop_right_click",
  "desktop_screenshot",
  "desktop_scroll",
  "desktop_select",
  "desktop_set_value",
  "desktop_skills_get",
  "desktop_snapshot",
  "desktop_toggle",
  "desktop_type",
  "desktop_wait",
];
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==", "base64");

/**
 * O `agent-desktop mcp` de mentira: responde o `initialize`, o `tools/list` e o `tools/call`, e anota em `calls.jsonl` cada chamada com
 * o ambiente dele. `desktop_wait` nunca responde; `desktop_click` num ref `ruim` falha; o print grava o PNG em `output_path`.
 */
const FAKE = `
import { spawn } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
const [log] = process.argv.slice(2);
const headed = process.argv.includes("--headed");
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
const text = (value, isError) => ({ content: [{ type: "text", text: JSON.stringify(value) }], ...(isError ? { isError: true } : {}) });
let buffer = "";
process.stdin.on("data", (data) => {
  buffer += data;
  for (let end = buffer.indexOf("\\n"); end >= 0; end = buffer.indexOf("\\n")) {
    const { id, method, params } = JSON.parse(buffer.slice(0, end));
    buffer = buffer.slice(end + 1);
    if (method === "initialize") send({ id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1" } } });
    if (method === "tools/list") {
      const names = ${JSON.stringify(DESKTOP_TOOLS)}.concat("desktop_sandbox_exec", "desktop_key_down", "desktop_session_start");
      send({ id, result: { tools: names.map((name) => ({ name, description: name, inputSchema: { type: "object", properties: { output_path: { type: "string" }, ref_id: { type: "string" } } } })) } });
    }
    if (method === "tools/call") {
      appendFileSync(log, JSON.stringify({ pid: process.pid, headed, name: params.name, args: params.arguments, env: process.env }) + "\\n");
      if (params.name === "desktop_wait") return;
      if (params.arguments?.ref_id === "spawn") {
        const child = spawn("sleep", ["60"], { stdio: "ignore", env: process.env });
        appendFileSync(log, JSON.stringify({ pid: process.pid, name: "spawned", child: child.pid, env: process.env }) + "\\n");
        return send({ id, result: text({ ok: true, data: { child: child.pid } }) });
      }
      if (params.name === "desktop_screenshot") {
        writeFileSync(params.arguments.output_path, Buffer.from("${PNG.toString("base64")}", "base64"));
        return send({ id, result: text({ ok: true, data: { path: params.arguments.output_path, base64: "A".repeat(4000) } }) });
      }
      if (params.arguments.ref_id === "ruim") return send({ id, result: text({ ok: false, error: { code: "STALE_REF" } }, true) });
      send({ id, result: text({ ok: true, data: { tool: params.name } }) });
    }
  }
});
`;

let base: string;
let root: string;
let log: string;
let fake: string;
let clock: { value: number };
const auth = testAuth({ now: () => clock.value });
const services: { box: Box; service: AgentBox }[] = [];

const screen: BoxScreen = {
  cdpEndpoint: "http://127.0.0.1:1",
  env: { DISPLAY: ":99", DBUS_SESSION_BUS_ADDRESS: "unix:path=/tmp/bus", ACCESSIBILITY_ENABLED: "1" },
  ready: async () => 1,
  status: () => "ready",
};

async function start(options: Partial<BoxOptions> = {}): Promise<{ url: string; box: Box }> {
  const box = new Box({
    workspaceRoot: root,
    idleMs: 30 * 60 * 1000,
    maxRuns: 4,
    now: () => clock.value,
    env: { PATH: process.env.PATH, HOME: join(root, ".home"), OP_SERVICE_ACCOUNT_TOKEN: "segredo-do-1password" },
    browser: { executablePath: findChromium() },
    screen,
    desktop: { command: process.execPath, args: [fake, log] },
    ...options,
  });
  await box.init();
  const service = createAgentBox({ box, authKeys: auth.keys, ownerUserId: "u-1", now: () => clock.value });
  const port = await service.listen();
  services.push({ box, service });
  return { url: `http://127.0.0.1:${port}`, box };
}

const token = (runId: string, projectId: string) => auth.token({ runId, projectId });

async function withClient<T>(url: string, runId: string, projectId: string, key: string | undefined, use: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ name: "teste", version: "1" });
  const headers = { authorization: `Bearer ${token(runId, projectId)}`, ...(key ? { "idempotency-key": key } : {}) };
  await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers } }));
  try {
    return await use(client);
  } finally {
    await client.close();
  }
}

interface Outcome {
  isError: boolean;
  text: string;
  content: { type: string; text?: string; mimeType?: string }[];
}

const callTool = (url: string, runId: string, projectId: string, name: string, args: Record<string, unknown> = {}, key?: string): Promise<Outcome> =>
  withClient(url, runId, projectId, key, async (client) => {
    const result = (await client.callTool({ name, arguments: args })) as { content: Outcome["content"]; isError?: boolean };
    return { isError: result.isError === true, text: result.content.map((block) => block.text ?? "").join(""), content: result.content };
  });

const listTools = (url: string) => withClient(url, "run-list", "proj-a", undefined, async (client) => (await client.listTools()).tools);

const calls = async (): Promise<{ pid: number; headed?: boolean; name?: string; child?: number; args?: Record<string, unknown>; env: Record<string, string> }[]> =>
  (await readFile(log, "utf8").catch(() => ""))
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));

/** A primeira chamada que o agent-desktop de mentira recebeu. */
const firstCall = async () => (await calls())[0] as Awaited<ReturnType<typeof calls>>[number];

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const until = async (condition: () => Promise<boolean> | boolean): Promise<void> => {
  const limit = Date.now() + 10_000;
  while (!(await condition())) {
    if (Date.now() > limit) throw new Error("prazo vencido");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "agent-box-desktop-")));
  root = join(base, "workspace");
  log = join(base, "calls.jsonl");
  fake = join(base, "fake-agent-desktop.mjs");
  await mkdir(join(root, ".home"), { recursive: true });
  await writeFile(fake, FAKE);
  clock = { value: Date.UTC(2026, 11, 21, 12, 0, 0) };
});

afterEach(async () => {
  for (const { box, service } of services.splice(0)) {
    await service.close();
    await box.close();
  }
  await rm(base, { recursive: true, force: true });
});

const desktopNames = (tools: { name: string }[]) =>
  tools
    .map((tool) => tool.name)
    .filter((name) => name.startsWith("desktop_"))
    .sort();

describe("quais ferramentas de tela o box oferece", { timeout: BOX_TEST_TIMEOUT_MS }, () => {
  it("com tela, a lista fechada, tirada do agent-desktop da versao fixada: so observar e agir", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { url } = await start({ desktop: undefined });
    const tools = await listTools(url);

    expect(desktopNames(tools)).toEqual(DESKTOP_TOOLS);
    // O print vai para o arquivo que o box escolhe: o modelo nao diz onde gravar.
    const shot = tools.find((tool) => tool.name === "desktop_screenshot");
    expect(Object.keys((shot?.inputSchema.properties ?? {}) as object)).not.toContain("output_path");
  });

  it("o que o agent-desktop listar alem da lista fica de fora (sandbox, sessao, tecla presa)", async () => {
    const { url } = await start();
    expect(desktopNames(await listTools(url))).toEqual(DESKTOP_TOOLS);
  });

  it("sem tela (modo local), nenhuma `desktop_*` aparece nem responde", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { url } = await start({ screen: undefined, layout: { kind: "local", folder: root } });

    expect(desktopNames(await listTools(url))).toEqual([]);
    const refused = await callTool(url, "run-1", "proj-a", "desktop_snapshot");
    expect(refused.isError).toBe(true);
    expect(await calls()).toEqual([]);
  });
});

describe("as regras das outras ferramentas do box valem para as da tela", { timeout: BOX_TEST_TIMEOUT_MS }, () => {
  it("uma execucao por vez usa a tela; o release libera e fecha o processo da outra", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { url, box } = await start();
    expect((await callTool(url, "run-1", "proj-a", "desktop_snapshot")).isError).toBe(false);
    await callTool(url, "run-1", "proj-a", "desktop_click", { ref_id: "@a:e1" });
    const first = box.desktopPids("run-1");
    expect(first).toHaveLength(2);

    const refused = await callTool(url, "run-2", "proj-b", "desktop_snapshot");
    expect(refused.isError).toBe(true);
    expect(refused.text).toMatch(/tela do computador está em uso pela execução run-1/);

    await fetch(`${url}/v1/runs/self/release`, { method: "POST", headers: { authorization: `Bearer ${token("run-1", "proj-a")}` } });
    await until(() => !first.some(alive));
    expect((await callTool(url, "run-2", "proj-b", "desktop_snapshot")).isError).toBe(false);
  });

  it("o programa aberto pelo desktop_launch herda a marca da execucao e morre no release e no cancel, sem tocar nos outros", async () => {
    const { url } = await start();
    const person = spawn("sleep", ["60"], { stdio: "ignore" });
    const other = spawn("sleep", ["60"], { stdio: "ignore", env: { ...process.env, BRAID_BOX_RUN: "outra-execucao" } });
    try {
      const spawnProgram = async (runId: string, projectId: string) => {
        const outcome = await callTool(url, runId, projectId, "desktop_click", { ref_id: "spawn" });
        expect(outcome.isError).toBe(false);
        const spawned = (await calls()).filter((call) => call.name === "spawned");
        return { child: spawned.at(-1)?.child as number, marker: spawned.at(-1)?.env.BRAID_BOX_RUN };
      };

      const first = await spawnProgram("run-1", "proj-a");
      expect(first.marker).toBeTruthy();
      expect(alive(first.child)).toBe(true);
      await fetch(`${url}/v1/runs/self/release`, { method: "POST", headers: { authorization: `Bearer ${token("run-1", "proj-a")}` } });
      await until(() => !alive(first.child));
      expect(alive(person.pid as number)).toBe(true);
      expect(alive(other.pid as number)).toBe(true);

      const second = await spawnProgram("run-2", "proj-b");
      expect(second.marker).toBeTruthy();
      expect(second.marker).not.toBe(first.marker);
      expect(alive(second.child)).toBe(true);
      await fetch(`${url}/v1/runs/self/cancel`, { method: "POST", headers: { authorization: `Bearer ${token("run-2", "proj-b")}` } });
      await until(() => !alive(second.child));
      expect(alive(person.pid as number)).toBe(true);
      expect(alive(other.pid as number)).toBe(true);
    } finally {
      for (const pid of [person.pid, other.pid]) if (pid !== undefined) try { process.kill(pid, "SIGKILL"); } catch { /* ja saiu */ }
    }
  });

  it("a chamada repetida com a mesma chave sai do diario: a acao acontece uma vez", async () => {
    const { url } = await start();
    const once = await callTool(url, "run-1", "proj-a", "desktop_click", { ref_id: "@a:e1" }, "run-1:call-1");
    const again = await callTool(url, "run-1", "proj-a", "desktop_click", { ref_id: "@a:e1" }, "run-1:call-1");

    expect(again.text).toBe(once.text);
    expect((await calls()).filter((call) => call.name === "desktop_click")).toHaveLength(1);
  });

  it("o clique vai pela acao do elemento, sem `--headed`; o resto usa entrada fisica, nos mesmos ambiente e pasta pessoal", async () => {
    const { url } = await start();
    for (const name of ["desktop_type", "desktop_click", "desktop_right_click", "desktop_press", "desktop_mouse_click"]) {
      await callTool(url, "run-1", "proj-a", name, { ref_id: "@a:e1" });
    }

    const made = await calls();
    expect(made.map((call) => [call.name, call.headed])).toEqual([
      ["desktop_type", true],
      ["desktop_click", false],
      ["desktop_right_click", false],
      ["desktop_press", true],
      ["desktop_mouse_click", true],
    ]);
    // As refs ficam em `$HOME/.agent-desktop`: com pastas diferentes, o clique nao acharia o que a leitura deu.
    expect(new Set(made.map((call) => call.env.HOME))).toEqual(new Set([join(root, ".home")]));
    expect(made[1]?.env.DISPLAY).toBe(made[0]?.env.DISPLAY);
  });

  it("o cancelamento mata os processos com a acao no ar", { timeout: TEST_TIMEOUT_MS }, async () => {
    const { url, box } = await start();
    await callTool(url, "run-1", "proj-a", "desktop_click", { ref_id: "@a:e1" });
    const waiting = callTool(url, "run-1", "proj-a", "desktop_wait", { ms: 600_000 }, "run-1:call-1");
    await until(async () => (await calls()).length === 2);
    const pids = box.desktopPids("run-1");
    expect(pids).toHaveLength(2);

    await fetch(`${url}/v1/runs/self/cancel`, { method: "POST", headers: { authorization: `Bearer ${token("run-1", "proj-a")}` } });

    expect((await waiting).isError).toBe(true);
    await until(() => !pids.some(alive));
  });

  it("o erro do agent-desktop volta como erro da ferramenta, com o motivo", async () => {
    const { url } = await start();
    const failed = await callTool(url, "run-1", "proj-a", "desktop_click", { ref_id: "ruim" });
    expect(failed.isError).toBe(true);
    expect(failed.text).toContain("STALE_REF");
  });

  it("o processo recebe o ambiente da tela e nunca o segredo do box", async () => {
    const { url } = await start();
    await callTool(url, "run-1", "proj-a", "desktop_list_apps");

    const { env } = await firstCall();
    expect(env).toMatchObject({ DISPLAY: ":99", DBUS_SESSION_BUS_ADDRESS: "unix:path=/tmp/bus", ACCESSIBILITY_ENABLED: "1", HOME: join(root, ".home") });
    expect(env).not.toHaveProperty("OP_SERVICE_ACCOUNT_TOKEN");
    expect(Object.values(env)).not.toContain("segredo-do-1password");
    // O agent-desktop recusa um diretorio de estado que o grupo ou os outros leem.
    expect((await stat(join(root, ".home", ".agent-desktop"))).mode & 0o777).toBe(0o700);
  });

  it("o `desktop_launch` passa pela mesma trava de comando destrutivo do `bash`", async () => {
    const { url } = await start();
    for (const args of [
      { app: "rm", args: ["-rf", "/workspace"] },
      { app: "bash", args: ["-c", "rm -rf /workspace"] },
    ]) {
      const refused = await callTool(url, "run-1", "proj-a", "desktop_launch", args);
      expect(refused.isError, args.app).toBe(true);
      expect(refused.text).toMatch(/destructive/);
    }
    expect(await calls()).toEqual([]);
    expect((await callTool(url, "run-1", "proj-a", "desktop_launch", { app: "xterm" })).isError).toBe(false);
  });
});

describe("o print da tela inteira", { timeout: BOX_TEST_TIMEOUT_MS }, () => {
  it("vai para um arquivo do projeto e o `read` o devolve como imagem: a imagem nao volta junto do print", async () => {
    const { url } = await start();
    const shot = await callTool(url, "run-1", "proj-a", "desktop_screenshot", { output_path: join(base, "fora.png") }, "run-1:call-1");

    expect(shot.isError, shot.text).toBe(false);
    expect(shot.content.map((block) => block.type)).toEqual(["text"]);
    expect(shot.text).not.toContain("AAAA");
    const path = /`(\.browser\/screen-[^`]+\.png)`/.exec(shot.text)?.[1] as string;
    expect(path, shot.text).toBeDefined();
    await expect(stat(join(base, "fora.png"))).rejects.toThrow();

    // Sem app nem janela, e a tela inteira.
    const { args } = await firstCall();
    expect(args).toEqual({ screen: 0, output_path: join(root, "proj-a", path) });

    const seen = await callTool(url, "run-1", "proj-a", "read", { path });
    expect(seen.content.some((block) => block.type === "image" && block.mimeType === "image/png")).toBe(true);
  });

  it("de uma janela ou de um app, o alvo do modelo vale", async () => {
    const { url } = await start();
    await callTool(url, "run-1", "proj-a", "desktop_screenshot", { app: "Chromium" });

    const { args } = await firstCall();
    expect(args?.app).toBe("Chromium");
    expect(args).not.toHaveProperty("screen");
  });
});
