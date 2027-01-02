import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, utimes, writeFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Box, type BoxLayout, INTERRUPTED_MESSAGE } from "./box/box";
import { statePaths, sweepState } from "./box/state";
import { type AgentBox, createAgentBox } from "./server";
import { testAuth } from "./testing/auth-token";

/** Um PNG de 1x1 pixel. */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

let root: string;
let clock: { value: number };
const auth = testAuth({ now: () => clock.value });
const started: { box: Box; service: AgentBox }[] = [];

interface StartOptions {
  env?: Record<string, string | undefined>;
  layout?: BoxLayout;
  stateRoot?: string;
  processBudget?: number;
  egressProxy?: string;
  idleMs?: number;
  maxRuns?: number;
  bootId?: string;
  withBox?: boolean;
}

/** Sobe um box de verdade (o do dono do teste, na pasta temporaria) e o servidor HTTP na frente dele. */
async function start(options: StartOptions = {}): Promise<{ url: string; box: Box }> {
  const box = new Box({
    workspaceRoot: root,
    idleMs: options.idleMs ?? 30 * 60 * 1000,
    maxRuns: options.maxRuns ?? 4,
    now: () => clock.value,
    ...(options.bootId ? { bootId: options.bootId } : {}),
    ...(options.env ? { env: options.env } : {}),
    ...(options.layout ? { layout: options.layout } : {}),
    ...(options.stateRoot ? { stateRoot: options.stateRoot } : {}),
    ...(options.processBudget ? { processBudget: options.processBudget } : {}),
    ...(options.egressProxy ? { egressProxy: options.egressProxy } : {}),
  });
  await box.init();
  const service = createAgentBox({ box: options.withBox === false ? undefined : box, authKeys: auth.keys, ownerUserId: "u-1", now: () => clock.value });
  const port = await service.listen();
  started.push({ box, service });
  return { url: `http://127.0.0.1:${port}`, box };
}

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "agent-box-")));
  clock = { value: Date.UTC(2026, 11, 17, 12, 0, 0) };
});

afterEach(async () => {
  for (const { box, service } of started.splice(0)) {
    await service.close();
    // Nada que o teste deixou no ar sobrevive a ele.
    await box.cancelRun("run-1", "proj-a");
  }
  await rm(root, { recursive: true, force: true });
});

const token = (overrides: { runId?: string; projectId?: string | null; role?: "coder" | "researcher" | "organizador"; ttlMs?: number; userId?: string } = {}) =>
  auth.token({
    userId: overrides.userId ?? "u-1",
    runId: overrides.runId ?? "run-1",
    projectId: overrides.projectId === undefined ? "proj-a" : overrides.projectId,
    role: overrides.role ?? "coder",
    exp: Math.floor(clock.value / 1000) + (overrides.ttlMs ?? 3600_000) / 1000,
  });

const otherAuth = testAuth();

interface ToolOutcome {
  status: number;
  text: string;
  isError: boolean;
  content: { type: string; text?: string; data?: string; mimeType?: string }[];
}

let rpcId = 0;
const MCP_HEADERS = { "content-type": "application/json", accept: "application/json, text/event-stream" };

/** O que um cliente MCP manda: um `tools/call` JSON-RPC por requisicao, com o Bearer e, se houver, a chave de idempotencia. */
async function call(url: string, name: string, args: Record<string, unknown>, options: { token?: string; key?: string; signal?: AbortSignal } = {}): Promise<ToolOutcome> {
  rpcId += 1;
  const response = await fetch(`${url}/mcp`, {
    method: "POST",
    headers: { ...MCP_HEADERS, authorization: `Bearer ${options.token ?? token()}`, ...(options.key ? { "idempotency-key": options.key } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", id: rpcId, method: "tools/call", params: { name, arguments: args } }),
    signal: options.signal,
  });
  if (response.status !== 200) return { status: response.status, text: await response.text(), isError: true, content: [] };
  const body = (await response.json()) as { result?: { content: ToolOutcome["content"]; isError?: boolean }; error?: { message: string } };
  const content = body.result?.content ?? [];
  return { status: 200, text: content.map((block) => block.text ?? "").join(""), isError: body.result?.isError === true, content };
}

const post = (url: string, path: string, options: { token?: string } = {}) =>
  fetch(`${url}${path}`, { method: "POST", headers: options.token ? { authorization: `Bearer ${options.token}` } : {} });

/**
 * Estes testes sobem o box de verdade (HTTP, MCP) e disparam processos (bash) com `sleep` de 0,3 a 1 s: levam 0,5 a 1 s numa maquina
 * livre e passam dos 5 s padrao quando a CPU esta disputada, porque cada processo espera a vez de rodar.
 */
const BOX_TEST_TIMEOUT_MS = 30_000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
// O prazo cobre a maquina ocupada: o comando de teste so comeca quando o processo dele ganha a vez da CPU.
async function waitFor(check: () => Promise<boolean>, what: string, timeoutMs = 20_000): Promise<void> {
  const limit = Date.now() + timeoutMs;
  while (Date.now() < limit) {
    if (await check()) return;
    await sleep(25);
  }
  throw new Error(`timed out waiting for ${what}`);
}
const exists = (path: string) => stat(path).then(() => true, () => false);
const lines = async (path: string) => (await readFile(path, "utf8")).split("\n").filter(Boolean);

describe("a credencial", { timeout: BOX_TEST_TIMEOUT_MS }, () => {
  it("GET /health responde ok sem credencial", async () => {
    const { url } = await start();

    const response = await fetch(`${url}/health`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });

  it("sem token, com token de outro segredo, adulterado ou vencido: 401 no MCP e em cada rota de controle", async () => {
    const { url } = await start();
    const forged = token().split(".");
    forged[1] = Buffer.from(JSON.stringify({ sub: "u-2", run: "run-1", prj: "proj-b", role: "coder", aud: "computer", iat: 1, exp: 9999999999, jti: "j" })).toString("base64url");
    const rejected = [undefined, "lixo", otherAuth.token({ exp: Math.floor(clock.value / 1000) + 100 }), forged.join("."), token({ ttlMs: 1000 })];
    clock.value += 5000;

    for (const bad of rejected) {
      const headers: Record<string, string> = { ...MCP_HEADERS, ...(bad ? { authorization: `Bearer ${bad}` } : {}) };
      expect((await fetch(`${url}/mcp`, { method: "POST", headers, body: "{}" })).status).toBe(401);
      expect((await fetch(`${url}/v1/runs/self/cancel`, { method: "POST", headers })).status).toBe(401);
      expect((await fetch(`${url}/v1/runs/self/release`, { method: "POST", headers })).status).toBe(401);
      expect((await fetch(`${url}/v1/workspace/instructions`, { headers })).status).toBe(401);
    }
    expect(await readdir(root)).toEqual([".box"]);
  });

  it("so o papel coder usa o box: um token de outro papel e 403", async () => {
    const { url } = await start();

    const outcome = await call(url, "ls", {}, { token: token({ role: "researcher" }) });

    expect(outcome.status).toBe(403);
  });

  it("o MCP so aceita POST, e outra rota e 404", async () => {
    const { url } = await start();

    expect((await fetch(`${url}/mcp`, { headers: { authorization: `Bearer ${token()}` } })).status).toBe(405);
    expect((await fetch(`${url}/outra`)).status).toBe(404);
  });

  it("fora de um container e sem o aval do dev o box nao tem ferramentas: so /health", async () => {
    const { url } = await start({ withBox: false });

    expect((await fetch(`${url}/health`)).status).toBe(200);
    expect((await call(url, "ls", {})).status).toBe(404);
    expect((await post(url, "/v1/runs/self/release", { token: token() })).status).toBe(404);
  });

  it("um token sem projeto e uma falha de ferramenta clara, e um id que nao serve de pasta tambem", async () => {
    const { url } = await start();

    expect((await call(url, "ls", {}, { token: token({ projectId: null }) })).text).toMatch(/não tem projeto/);
    for (const projectId of [".box", "..", "a/b", ".oculto"]) {
      const outcome = await call(url, "ls", {}, { token: token({ projectId }) });
      expect(outcome.isError, projectId).toBe(true);
      expect(outcome.text).toMatch(/nome de pasta/);
    }
  });
});

describe("o box e de um usuario so (ADR 0057)", { timeout: BOX_TEST_TIMEOUT_MS }, () => {
  it("um token do auth de outro usuario e 403 em toda rota, e nada e tocado", async () => {
    const { url } = await start();
    const other = token({ userId: "u-2" });

    const outcome = await call(url, "write", { path: "x.txt", content: "nao" }, { token: other });
    expect(outcome.status).toBe(403);
    expect(outcome.text).toContain("not_the_owner");
    expect((await post(url, "/v1/runs/self/cancel", { token: other })).status).toBe(403);
    expect((await post(url, "/v1/runs/self/release", { token: other })).status).toBe(403);
    expect((await fetch(`${url}/v1/workspace/instructions`, { headers: { authorization: `Bearer ${other}` } })).status).toBe(403);
    expect(await readdir(root)).toEqual([".box"]);
  });

  it("dois boxes, dois donos: o token de A nao abre o box de B, e cada um so ve a propria pasta", async () => {
    const rootB = await realpath(await mkdtemp(join(tmpdir(), "agent-box-b-")));
    const boxB = new Box({ workspaceRoot: rootB, idleMs: 60_000, maxRuns: 4, now: () => clock.value });
    await boxB.init();
    const serviceB = createAgentBox({ box: boxB, authKeys: auth.keys, ownerUserId: "u-2", now: () => clock.value });
    const urlB = `http://127.0.0.1:${await serviceB.listen()}`;
    started.push({ box: boxB, service: serviceB });
    const { url: urlA } = await start();
    try {
      // A com o proprio token, no box de B: o box e de outro dono.
      expect((await call(urlB, "write", { path: "de-a.txt", content: "a" }, { token: token() })).status).toBe(403);
      // A forjando o id de B no token: o token valido de B nao e de A.
      expect((await call(urlB, "ls", {}, { token: token({ userId: "u-2" }) })).isError).toBe(false);
      // B no proprio box trabalha; no box de A, nao.
      const tokenB = token({ userId: "u-2" });
      expect((await call(urlB, "write", { path: "de-b.txt", content: "b" }, { token: tokenB })).isError).toBe(false);
      expect((await call(urlA, "ls", {}, { token: tokenB })).status).toBe(403);

      expect(await readdir(join(rootB, "proj-a"))).toEqual(["de-b.txt"]);
      expect(await readdir(root)).toEqual([".box"]);
    } finally {
      await rm(rootB, { recursive: true, force: true });
    }
  });

  it("sem dono configurado nenhum token vale", async () => {
    const box = new Box({ workspaceRoot: root, idleMs: 60_000, maxRuns: 4, now: () => clock.value });
    await box.init();
    const service = createAgentBox({ box, authKeys: auth.keys, now: () => clock.value });
    const url = `http://127.0.0.1:${await service.listen()}`;
    started.push({ box, service });

    expect((await call(url, "ls", {})).status).toBe(401);
  });
});

describe("o modo local: acesso completo no computador do dono", { timeout: BOX_TEST_TIMEOUT_MS }, () => {
  it("o bash roda na pasta escolhida, um caminho absoluto fora dela vale, e o estado do box fica fora da pasta", async () => {
    const folder = join(root, "meus-arquivos");
    const elsewhere = join(root, "outra-pasta");
    const state = join(root, "estado");
    const { mkdir: makeDir } = await import("node:fs/promises");
    await makeDir(folder);
    await makeDir(elsewhere);
    const box = new Box({ workspaceRoot: root, layout: { kind: "local", folder }, stateRoot: state, idleMs: 60_000, maxRuns: 4, now: () => clock.value });
    await box.init();
    const service = createAgentBox({ box, authKeys: auth.keys, ownerUserId: "u-1", now: () => clock.value });
    const url = `http://127.0.0.1:${await service.listen()}`;
    started.push({ box, service });

    expect((await call(url, "bash", { command: "pwd" })).text.trim()).toBe(folder);
    expect((await call(url, "write", { path: join(elsewhere, "fora.txt"), content: "ok" })).isError).toBe(false);
    expect(await readFile(join(elsewhere, "fora.txt"), "utf8")).toBe("ok");
    expect((await call(url, "write", { path: "dentro.txt", content: "ok" }, { key: "run-1:k1" })).isError).toBe(false);

    expect(await readdir(folder)).toEqual(["dentro.txt"]);
    expect(await exists(join(state, "journal"))).toBe(true);
    // Uma pasta, uma execucao por vez: outra execucao, mesmo de outro projeto, espera a posse.
    const second = await call(url, "ls", {}, { token: token({ runId: "run-2", projectId: "proj-b" }) });
    expect(second.isError).toBe(true);
  });

  it("o dono continua valendo no modo local: o token de outro usuario e 403", async () => {
    const box = new Box({ workspaceRoot: root, layout: { kind: "local", folder: root }, stateRoot: join(root, ".estado"), idleMs: 60_000, maxRuns: 4, now: () => clock.value });
    await box.init();
    const service = createAgentBox({ box, authKeys: auth.keys, ownerUserId: "u-1", now: () => clock.value });
    const url = `http://127.0.0.1:${await service.listen()}`;
    started.push({ box, service });

    expect((await call(url, "bash", { command: "pwd" }, { token: token({ userId: "u-2" }) })).status).toBe(403);
  });
});

describe("o MCP do box", { timeout: BOX_TEST_TIMEOUT_MS }, () => {
  it("um cliente MCP de verdade lista as sete ferramentas do workspace (e as do navegador, `browser_*`) e chama uma", async () => {
    const { url } = await start();
    const client = new Client({ name: "teste", version: "0.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token()}` } } }));

    const { tools } = await client.listTools();
    const written = await client.callTool({ name: "write", arguments: { path: "a.txt", content: "oi" } });

    const names = tools.map((tool) => tool.name);
    expect(names.filter((name) => !name.startsWith("browser_")).sort()).toEqual(["bash", "edit", "find", "grep", "ls", "read", "write"]);
    expect(names).toContain("browser_navigate");
    expect(tools.find((tool) => tool.name === "bash")?.inputSchema).toMatchObject({ type: "object", required: ["command"] });
    expect(client.getInstructions()).toMatch(/Workspace tools/);
    expect(written.isError).toBeUndefined();
    await client.close();
  });

  it("write, read, edit, ls, find, grep e bash trabalham no workspace do projeto do token", async () => {
    const { url } = await start();

    expect((await call(url, "write", { path: "src/a.ts", content: "export const alvo = 1;\n" })).text).toMatch(/Wrote src\/a.ts/);
    expect((await call(url, "read", { path: "src/a.ts" })).text).toBe("export const alvo = 1;\n");
    expect((await call(url, "edit", { path: "src/a.ts", edits: [{ old_text: "alvo = 1", new_text: "alvo = 2" }] })).text).toMatch(/Edited src\/a.ts/);
    expect((await call(url, "ls", { path: "src" })).text).toContain("a.ts");
    expect((await call(url, "find", { pattern: "*.ts" })).text).toContain("src/a.ts");
    expect((await call(url, "grep", { pattern: "alvo" })).text).toBe("src/a.ts:1: export const alvo = 2;");
    expect((await call(url, "bash", { command: "cat src/a.ts && pwd" })).text).toContain(join(root, "proj-a"));
    expect(await readFile(join(root, "proj-a/src/a.ts"), "utf8")).toBe("export const alvo = 2;\n");
  });

  it("read devolve uma imagem como imagem, e um arquivo binario que nao e imagem e recusado", async () => {
    const { url } = await start();
    await call(url, "bash", { command: "true" });
    await writeFile(join(root, "proj-a/print.png"), PNG);
    await writeFile(join(root, "proj-a/dados.bin"), Buffer.from([0, 1, 2, 3]));

    const image = await call(url, "read", { path: "print.png" });
    const binary = await call(url, "read", { path: "dados.bin" });

    expect(image.isError).toBe(false);
    expect(image.content.find((block) => block.type === "image")).toEqual({ type: "image", data: PNG.toString("base64"), mimeType: "image/png" });
    expect(binary.isError).toBe(true);
    expect(binary.text).toMatch(/binary/);
  });

  it("a falha de uma ferramenta e um resultado com isError, nao um erro do protocolo: a regra de ler antes de editar, o comando destrutivo e a ferramenta que nao existe", async () => {
    const { url } = await start();
    await call(url, "bash", { command: "echo um > x.txt" });

    const unread = await call(url, "write", { path: "x.txt", content: "dois" });
    const destructive = await call(url, "bash", { command: "sudo ls" });
    const missing = await call(url, "nao_existe", {});
    const exitCode = await call(url, "bash", { command: "echo antes; exit 3" });

    expect([unread, destructive, missing, exitCode].map((outcome) => [outcome.status, outcome.isError])).toEqual([[200, true], [200, true], [200, true], [200, true]]);
    expect(unread.text).toMatch(/read/i);
    expect(destructive.text).toMatch(/sudo/);
    expect(missing.text).toMatch(/nao_existe/);
    expect(exitCode.text).toContain("antes");
    expect(exitCode.text).toContain("exited with code 3");
  });

  it("o ledger de leitura vale pela execucao inteira, em varias requisicoes", async () => {
    const { url } = await start();
    await call(url, "write", { path: "y.txt", content: "a\n" });
    await call(url, "read", { path: "y.txt" });

    expect((await call(url, "edit", { path: "y.txt", edits: [{ old_text: "a", new_text: "b" }] })).isError).toBe(false);
  });
});

describe("o confinamento ao projeto do token", { timeout: BOX_TEST_TIMEOUT_MS }, () => {
  it("o workspace de cada projeto e `WORKSPACE_ROOT/<projectId>`, criado na primeira chamada", async () => {
    const { url } = await start();
    expect(await exists(join(root, "proj-a"))).toBe(false);

    await call(url, "ls", {});

    expect((await stat(join(root, "proj-a"))).isDirectory()).toBe(true);
  });

  it("uma execucao nao le nem grava fora da pasta do projeto: `..`, caminho absoluto, o projeto vizinho e o estado do box", async () => {
    const { url } = await start();
    await call(url, "write", { path: "meu.txt", content: "meu" }, { token: token({ runId: "run-b", projectId: "proj-b" }) });
    await call(url, "ls", {});

    const outcomes = await Promise.all([
      call(url, "read", { path: "../proj-b/meu.txt" }),
      call(url, "read", { path: join(root, "proj-b/meu.txt") }),
      call(url, "write", { path: "../escapou.txt", content: "x" }),
      call(url, "ls", { path: "../.box/posses" }),
      call(url, "ls", { path: join(root, ".box") }),
      call(url, "grep", { pattern: "meu", path: ".." }),
    ]);

    for (const outcome of outcomes) {
      expect(outcome.isError).toBe(true);
      expect(outcome.text).toMatch(/outside the workspace/);
    }
    expect(await exists(join(root, "escapou.txt"))).toBe(false);
  });

  it("o projeto e o do token: um argumento `projectId` na ferramenta nao muda de workspace", async () => {
    const { url } = await start();
    await call(url, "write", { path: "so-do-b.txt", content: "b" }, { token: token({ runId: "run-b", projectId: "proj-b" }) });

    const listing = await call(url, "ls", { projectId: "proj-b", path: "." });

    expect(listing.text).not.toContain("so-do-b.txt");
  });

  it("um symlink que aponta para fora do projeto nao leva ate la", async () => {
    const { url } = await start();
    await call(url, "write", { path: "alvo.txt", content: "segredo" }, { token: token({ runId: "run-b", projectId: "proj-b" }) });
    await call(url, "bash", { command: `ln -s ${join(root, "proj-b/alvo.txt")} atalho.txt` });

    const outcome = await call(url, "read", { path: "atalho.txt" });

    expect(outcome.isError).toBe(true);
    expect(outcome.text).toMatch(/outside the workspace/);
  });

  it("a saida longa de um comando fica numa pasta que so a propria execucao le", async () => {
    const { url } = await start();

    const long = await call(url, "bash", { command: "seq 1 5000" });
    const spill = long.text.match(/(\/\S+\.log)/)?.[1];

    expect(spill).toBeDefined();
    expect(spill).toContain(join(root, ".box/spill"));
    expect((await call(url, "read", { path: spill as string })).text).toContain("1\n2\n3");
    expect((await call(url, "read", { path: spill as string }, { token: token({ runId: "run-b", projectId: "proj-b" }) })).isError).toBe(true);
  });
});

describe("o diario de chamadas", { timeout: BOX_TEST_TIMEOUT_MS }, () => {
  it("a chamada repetida devolve o resultado guardado sem rodar de novo: o bash que escreve num arquivo roda uma vez", async () => {
    const { url } = await start();
    const command = "echo rodou >> contador.txt; echo saida-$(wc -l < contador.txt)";

    const first = await call(url, "bash", { command }, { key: "run-1:call-1" });
    const repeated = await call(url, "bash", { command }, { key: "run-1:call-1" });
    const other = await call(url, "bash", { command }, { key: "run-1:call-2" });

    expect(first.text).toContain("saida-1");
    expect(repeated).toEqual(first);
    expect(other.text).toContain("saida-2");
    expect(await lines(join(root, "proj-a/contador.txt"))).toHaveLength(2);
  });

  it("guarda o resultado do jeito que o MCP devolve, com isError", async () => {
    const { url } = await start();

    const first = await call(url, "bash", { command: "echo falhou; exit 2" }, { key: "run-1:call-1" });
    const repeated = await call(url, "bash", { command: "echo falhou; exit 2" }, { key: "run-1:call-1" });

    expect(first.isError).toBe(true);
    expect(repeated).toEqual(first);
  });

  it("a repeticao durante a execucao espera o resultado da primeira, sem rodar de novo", async () => {
    const { url } = await start();
    const command = "echo rodou >> contador.txt; sleep 0.6; echo pronto";

    const first = call(url, "bash", { command }, { key: "run-1:call-1" });
    await waitFor(() => exists(join(root, "proj-a/contador.txt")), "o comando comecar");
    const startedWaiting = Date.now();
    const repeated = await call(url, "bash", { command }, { key: "run-1:call-1" });

    expect(Date.now() - startedWaiting).toBeGreaterThan(200);
    expect(repeated.text).toContain("pronto");
    expect(repeated).toEqual(await first);
    expect(await lines(join(root, "proj-a/contador.txt"))).toHaveLength(1);
  });

  it("depois de um restart do box, uma chamada que ficou `running` volta com o erro de resultado desconhecido", async () => {
    const first = await start({ bootId: "boot-1" });
    const running = call(first.url, "bash", { command: "echo rodou >> contador.txt; sleep 30" }, { key: "run-1:call-1" });
    await waitFor(() => exists(join(root, "proj-a/contador.txt")), "o comando comecar");

    // Outro processo sobre o mesmo volume: o do box reiniciado.
    const second = await start({ bootId: "boot-2" });
    const repeated = await call(second.url, "bash", { command: "echo rodou >> contador.txt; sleep 30" }, { key: "run-1:call-1" });
    const again = await call(second.url, "bash", { command: "echo rodou >> contador.txt; sleep 30" }, { key: "run-1:call-1" });

    expect(repeated.isError).toBe(true);
    expect(repeated.text).toBe(INTERRUPTED_MESSAGE);
    expect(again).toEqual(repeated);
    expect(await lines(join(root, "proj-a/contador.txt"))).toHaveLength(1);
    await first.box.cancelRun("run-1", "proj-a");
    await running;
  });

  it("o comando continua quando o cliente fecha a conexao, e o resultado fica no diario", async () => {
    const { url } = await start();
    const command = "sleep 0.5; echo escrito > feito.txt; echo terminou";
    const abort = new AbortController();

    const gone = call(url, "bash", { command }, { key: "run-1:call-1", signal: abort.signal }).catch((error: Error) => error.name);
    await sleep(150);
    abort.abort();
    expect(await gone).toBe("AbortError");

    await waitFor(() => exists(join(root, "proj-a/feito.txt")), "o comando acabar sozinho");
    const repeated = await call(url, "bash", { command }, { key: "run-1:call-1" });
    expect(repeated.text).toContain("terminou");
    expect(await lines(join(root, "proj-a/feito.txt"))).toHaveLength(1);
  });

  it("sem chave a chamada roda sem diario e tambem continua quando o cliente fecha a conexao; so o cancelamento a mata", async () => {
    const { url } = await start();
    await call(url, "bash", { command: "echo oi" });
    expect(await readdir(statePaths(root).journal)).toEqual([]);

    const abort = new AbortController();
    const gone = call(url, "bash", { command: "echo comecou > comecou.txt; sleep 0.4; echo terminou > fim.txt" }, { signal: abort.signal }).catch(() => undefined);
    await waitFor(() => exists(join(root, "proj-a/comecou.txt")), "o comando comecar");
    abort.abort();
    await gone;

    await waitFor(() => exists(join(root, "proj-a/fim.txt")), "o comando acabar sozinho");
    expect(await readdir(statePaths(root).journal)).toEqual([]);

    const forever = call(url, "bash", { command: "echo comecou2 > comecou2.txt; sleep 30; echo nao-devia > fim2.txt" });
    await waitFor(() => exists(join(root, "proj-a/comecou2.txt")), "o segundo comando comecar");
    await post(url, "/v1/runs/self/cancel", { token: token() });
    expect((await forever).isError).toBe(true);
    expect(await exists(join(root, "proj-a/fim2.txt"))).toBe(false);
  });

  it("uma chave que nao e do runId do token, um formato invalido e duas chamadas na mesma requisicao sao 400", async () => {
    const { url } = await start();
    const headers = { ...MCP_HEADERS, authorization: `Bearer ${token()}` };
    const body = (id: number) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "ls", arguments: {} } });

    const foreign = await fetch(`${url}/mcp`, { method: "POST", headers: { ...headers, "idempotency-key": "run-2:call-1" }, body: JSON.stringify(body(1)) });
    const malformed = await fetch(`${url}/mcp`, { method: "POST", headers: { ...headers, "idempotency-key": "run-1:com espaco" }, body: JSON.stringify(body(2)) });
    const batch = await fetch(`${url}/mcp`, { method: "POST", headers: { ...headers, "idempotency-key": "run-1:call-1" }, body: JSON.stringify([body(3), body(4)]) });

    expect([foreign.status, malformed.status, batch.status]).toEqual([400, 400, 400]);
  });
});

describe("o cancelamento", { timeout: BOX_TEST_TIMEOUT_MS }, () => {
  it("POST /v1/runs/self/cancel mata o comando em andamento e libera a posse", async () => {
    const { url } = await start();
    // O `sleep` e um filho do shell, em segundo plano: matar so o shell deixaria o filho vivo.
    const command = "sleep 30 & echo $! > sleep.pid; echo comecou > comecou.txt; wait; echo nao-devia > fim.txt";
    const running = call(url, "bash", { command }, { key: "run-1:call-1" });
    await waitFor(() => exists(join(root, "proj-a/comecou.txt")), "o comando comecar");

    const response = await post(url, "/v1/runs/self/cancel", { token: token() });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, aborted: 1, released: true });
    const outcome = await running;
    expect(outcome.isError).toBe(true);
    expect(outcome.text).toMatch(/aborted/);
    await sleep(200);
    expect(await exists(join(root, "proj-a/fim.txt"))).toBe(false);
    // O processo morreu de verdade: nem o filho do shell sobrou.
    const pid = Number((await readFile(join(root, "proj-a/sleep.pid"), "utf8")).trim());
    expect(() => process.kill(pid, 0)).toThrow();
    // A posse foi liberada: outra execucao entra.
    expect((await call(url, "ls", {}, { token: token({ runId: "run-2" }) })).isError).toBe(false);
  });

  it("o cancelamento so mexe na execucao do token, e cancelar sem nada no ar nao falha", async () => {
    const { url } = await start();
    await call(url, "ls", {});

    const other = await post(url, "/v1/runs/self/cancel", { token: token({ runId: "run-2", projectId: "proj-b" }) });
    const own = await post(url, "/v1/runs/self/cancel", { token: token() });

    expect(await other.json()).toMatchObject({ aborted: 0, released: false });
    expect(await own.json()).toMatchObject({ aborted: 0, released: true });
  });
});

describe("a posse do workspace", { timeout: BOX_TEST_TIMEOUT_MS }, () => {
  const runB = () => token({ runId: "run-2" });

  it("a segunda execucao no mesmo projeto recebe `workspace ocupado`, e a de outro projeto roda", async () => {
    const { url } = await start();
    await call(url, "write", { path: "a.txt", content: "a" });

    const busy = await call(url, "ls", {}, { token: runB() });
    const otherProject = await call(url, "ls", {}, { token: token({ runId: "run-2", projectId: "proj-b" }) });

    expect(busy.isError).toBe(true);
    expect(busy.text).toBe("O workspace deste projeto está ocupado pela execução run-1; tente de novo quando ela acabar.");
    expect(otherProject.isError).toBe(false);
    expect(otherProject.text).not.toContain("a.txt");
  });

  it("a posse vence depois de AGENT_BOX_IDLE_MS parado, e cada chamada a renova", async () => {
    const { url } = await start({ idleMs: 60_000 });
    await call(url, "ls", {});

    clock.value += 50_000;
    await call(url, "ls", {});
    clock.value += 50_000;
    expect((await call(url, "ls", {}, { token: runB() })).text).toMatch(/ocupado pela execução run-1/);

    clock.value += 60_000;
    expect((await call(url, "ls", {}, { token: runB() })).isError).toBe(false);
    expect((await call(url, "ls", {})).text).toMatch(/ocupado pela execução run-2/);
  });

  it("um comando longo no ar mantem a posse, mesmo parada alem do prazo", async () => {
    const { url } = await start({ idleMs: 60_000 });
    const running = call(url, "bash", { command: "echo comecou > comecou.txt; sleep 0.6" });
    await waitFor(() => exists(join(root, "proj-a/comecou.txt")), "o comando comecar");

    clock.value += 120_000;

    expect((await call(url, "ls", {}, { token: runB() })).text).toMatch(/ocupado pela execução run-1/);
    await running;
  });

  it("POST /v1/runs/self/release larga a posse", async () => {
    const { url } = await start();
    await call(url, "ls", {});

    const response = await post(url, "/v1/runs/self/release", { token: token() });

    expect(await response.json()).toMatchObject({ ok: true, released: true });
    expect((await call(url, "ls", {}, { token: runB() })).isError).toBe(false);
  });

  it("a posse sobrevive a um restart do box", async () => {
    const first = await start({ bootId: "boot-1" });
    await call(first.url, "ls", {});

    const second = await start({ bootId: "boot-2" });

    expect((await call(second.url, "ls", {}, { token: runB() })).text).toMatch(/ocupado pela execução run-1/);
  });

  it("o teto global AGENT_BOX_MAX_RUNS: acima dele, um erro de ferramenta claro; quem ja tem posse segue, e liberar abre vaga", async () => {
    const { url } = await start({ maxRuns: 2 });
    const as = (n: number) => token({ runId: `run-${n}`, projectId: `proj-${n}` });
    await call(url, "ls", {}, { token: as(1) });
    await call(url, "ls", {}, { token: as(2) });

    const third = await call(url, "ls", {}, { token: as(3) });
    const first = await call(url, "ls", {}, { token: as(1) });

    expect(third.isError).toBe(true);
    expect(third.text).toBe("O box está com o limite de 2 execuções com workspace; tente de novo quando alguma acabar.");
    expect(first.isError).toBe(false);

    await post(url, "/v1/runs/self/release", { token: as(1) });
    expect((await call(url, "ls", {}, { token: as(3) })).isError).toBe(false);
  });

  it("uma posse vencida nao conta para o teto", async () => {
    const { url } = await start({ maxRuns: 1, idleMs: 60_000 });
    await call(url, "ls", {}, { token: token({ runId: "run-1", projectId: "proj-1" }) });
    clock.value += 61_000;

    expect((await call(url, "ls", {}, { token: token({ runId: "run-2", projectId: "proj-2" }) })).isError).toBe(false);
  });
});

describe("o fim da execucao leva o que ela deixou rodando", { timeout: BOX_TEST_TIMEOUT_MS }, () => {
  const runB = () => token({ runId: "run-2", projectId: "proj-b" });
  const alive = (pid: number): boolean => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  /** Um processo em segundo plano por jeito de escapar do shell; cada um grava o proprio pid. */
  const LEFTOVERS = {
    // O que fica no grupo do shell.
    plano: "bash -c 'echo $$ > plano.pid; exec sleep 60' >/dev/null 2>&1 &",
    // Sessao e grupo novos: matar o grupo do shell nao o alcanca.
    sessao: "setsid bash -c 'echo $$ > sessao.pid; exec sleep 60' >/dev/null 2>&1 &",
    // Sem o ambiente do comando, mas no grupo do shell.
    ambiente: "env -i /bin/sh -c 'echo $$ > ambiente.pid; exec sleep 60' >/dev/null 2>&1 &",
  };
  const COMMAND = `${Object.values(LEFTOVERS).join("\n")}\nsleep 0.3`;

  async function leftovers(url: string, project: string, runToken: string): Promise<number[]> {
    const started = await call(url, "bash", { command: COMMAND }, { token: runToken });
    expect(started.isError, started.text).toBe(false);
    const files = Object.keys(LEFTOVERS).map((name) => join(root, project, `${name}.pid`));
    await waitFor(async () => (await Promise.all(files.map(async (file) => (await readFile(file, "utf8").catch(() => "")).trim() !== ""))).every(Boolean), "os processos subirem");
    const pids = await Promise.all(files.map(async (file) => Number((await readFile(file, "utf8")).trim())));
    expect(pids.every(alive)).toBe(true);
    return pids;
  }

  const gone = (pids: number[]) => waitFor(async () => !pids.some(alive), `os processos ${pids.join()} morrerem`, 5000);

  it.each(["release", "cancel"] as const)("%s mata os processos da execucao, e os de outra execucao continuam", async (action) => {
    const { url } = await start();
    const mine = await leftovers(url, "proj-a", token());
    const other = await leftovers(url, "proj-b", runB());

    await post(url, `/v1/runs/self/${action}`, { token: token() });

    await gone(mine);
    expect(other.every(alive)).toBe(true);
    await post(url, "/v1/runs/self/cancel", { token: runB() });
    await gone(other);
  });

  it("o release mata tambem o comando que ainda estava no ar", async () => {
    const { url } = await start();
    const running = call(url, "bash", { command: "echo $$ > no-ar.pid; sleep 30; echo nao-devia > fim.txt" });
    await waitFor(async () => (await readFile(join(root, "proj-a/no-ar.pid"), "utf8").catch(() => "")).trim() !== "", "o comando comecar");

    await post(url, "/v1/runs/self/release", { token: token() });

    expect((await running).text).toMatch(/aborted/);
    expect(await exists(join(root, "proj-a/fim.txt"))).toBe(false);
  });

  it("a posse que vence parada leva os processos, e a que ainda vale os deixa", async () => {
    const { url, box } = await start({ idleMs: 60_000 });
    const mine = await leftovers(url, "proj-a", token());
    clock.value += 30_000;
    const other = await leftovers(url, "proj-b", runB());

    await box.sweepRuns();
    expect([...mine, ...other].every(alive)).toBe(true);
    clock.value += 31_000;
    await box.sweepRuns();

    await gone(mine);
    expect(other.every(alive)).toBe(true);
    await post(url, "/v1/runs/self/cancel", { token: runB() });
    await gone(other);
  });

  it("depois de um reinicio do box, o release ainda acha os processos que a execucao deixou", async () => {
    const first = await start({ bootId: "boot-1" });
    const pids = await leftovers(first.url, "proj-a", token());

    const second = await start({ bootId: "boot-2" });
    await post(second.url, "/v1/runs/self/release", { token: token() });

    // Depois do reinicio so a marca do ambiente os identifica: o `env -i` e a excecao (o grupo dele o box esqueceu).
    await gone(pids.slice(0, 2));
    process.kill(pids[2] as number, "SIGKILL");
  });
});

describe("a pasta pessoal do terminal", { timeout: BOX_TEST_TIMEOUT_MS }, () => {
  const runB = () => token({ runId: "run-2", projectId: "proj-b" });
  const bash = async (url: string, command: string, runToken = token()) => (await call(url, "bash", { command }, { token: runToken })).text;
  let person: string;

  beforeEach(async () => {
    person = join(root, ".pessoa");
    await mkdir(person, { recursive: true });
    await writeFile(join(person, ".gitconfig"), "[user]\n\tname = Pessoa\n");
  });

  const environment = () => ({ PATH: process.env.PATH, HOME: person, XDG_CONFIG_HOME: join(person, ".config") });

  it("cada execucao tem a sua, vazia, e o que uma grava na configuracao a outra nao ve", async () => {
    const { url } = await start({ env: environment() });

    const first = (await bash(url, 'echo "$HOME"; git config --global alias.st status; ls -A "$HOME"')).split("\n");
    const second = await bash(url, 'echo "$HOME"; git config --global alias.st || echo sem-config; echo "[$XDG_CONFIG_HOME]"', runB());
    const again = await bash(url, "git config --global alias.st");

    expect(first[0]).not.toBe(person);
    expect(second.split("\n")[0]).not.toBe(first[0]);
    expect(second).toContain("sem-config");
    expect(second).toContain("[]");
    // A mesma execucao, na chamada seguinte, encontra o que gravou.
    expect(again.trim()).toBe("status");
    expect(await readFile(join(person, ".gitconfig"), "utf8")).not.toContain("alias");
  });

  it("a da execucao e a mesma depois de um release (a conversa retomada) e de um reinicio do box", async () => {
    const first = await start({ env: environment(), bootId: "boot-1" });
    await bash(first.url, 'echo lembrado > "$HOME/nota"');
    await post(first.url, "/v1/runs/self/release", { token: token() });

    const second = await start({ env: environment(), bootId: "boot-2" });

    expect(await bash(second.url, 'cat "$HOME/nota"')).toBe("lembrado\n");
  });

  it("no modo local, o git ainda sabe quem e a pessoa, sem deixar a execucao mudar o arquivo dela, e o cache e o dela", async () => {
    const stateRoot = join(root, ".estado");
    const { url } = await start({ env: environment(), layout: { kind: "local", folder: root }, stateRoot });

    const seen = await bash(url, 'git config --global --includes user.name; git config --global user.name Outro; echo "$XDG_CACHE_HOME"');

    expect(seen).toContain("Pessoa");
    expect(seen).toContain(join(person, ".cache"));
    expect(await readFile(join(person, ".gitconfig"), "utf8")).not.toContain("Outro");
  });

  it("as pastas velhas saem junto do diario", async () => {
    const { url } = await start({ env: environment() });
    const home = (await bash(url, 'echo -n "$HOME"')).trim();

    await sweepState(statePaths(root), 7 * 24 * 3600_000, Date.now() + 8 * 24 * 3600_000);

    expect(await exists(home)).toBe(false);
  });
});

describe("o teto de processos no computador do dono", { timeout: BOX_TEST_TIMEOUT_MS }, () => {
  /**
   * Sobe processos a partir de um so ate o sistema recusar um. O teto soma ao que o usuario tinha na hora: os outros programas dele que
   * terminam no meio (a bateria ao lado) abrem espaco, dai a folga de 3000 e nao um numero perto do teto.
   */
  const SPAWN = `node -e 'const { spawn } = require("node:child_process"); let refused = 0; const all = [];
    while (refused === 0 && all.length < 3000) { try { const child = spawn("sleep", ["60"], { stdio: "ignore" }); child.on("error", () => {}); if (child.pid === undefined) refused += 1; else all.push(child); } catch { refused += 1; } }
    for (const child of all) child.kill("SIGKILL"); console.log("recusados=" + refused)'`;

  it("um comando que dispara processos sem parar esbarra no teto", async () => {
    const stateRoot = join(root, ".estado");
    const { url } = await start({ layout: { kind: "local", folder: root }, stateRoot, processBudget: 200 });

    const outcome = await call(url, "bash", { command: SPAWN });

    expect(Number(/recusados=(\d+)/.exec(outcome.text)?.[1]), outcome.text).toBeGreaterThan(0);
  });

  it("no box do conteiner nao ha teto por usuario no comando: a contagem e do sistema inteiro, e o limite e o do conteiner", async () => {
    const { url } = await start({ processBudget: 200 });

    const outcome = await call(url, "bash", { command: "ulimit -u" });

    expect(outcome.text.trim()).toBe(execFileSync("bash", ["-c", "ulimit -u"], { encoding: "utf8" }).trim());
  });
});

describe("GET /v1/workspace/instructions", { timeout: BOX_TEST_TIMEOUT_MS }, () => {
  const get = (url: string, options: { token?: string; query?: string } = {}) => fetch(`${url}/v1/workspace/instructions${options.query ?? ""}`, { headers: { authorization: `Bearer ${options.token ?? token()}` } });

  it("sem AGENTS.md no workspace (ou sem pasta ainda) e 204", async () => {
    const { url } = await start();
    expect((await get(url)).status).toBe(204);

    await call(url, "ls", {});

    expect((await get(url)).status).toBe(204);
  });

  it("com o AGENTS.md do repositorio no workspace do projeto devolve o texto, e so o do projeto do token", async () => {
    const { url } = await start();
    await call(url, "write", { path: "AGENTS.md", content: "# Regras\nUse pnpm.\n" });
    await call(url, "write", { path: "AGENTS.md", content: "# Do outro\n" }, { token: token({ runId: "run-b", projectId: "proj-b" }) });

    const response = await get(url);

    expect(response.status).toBe(200);
    const body = (await response.json()) as { text: string; files: string[]; truncated: boolean };
    expect(body.files).toEqual(["AGENTS.md"]);
    expect(body.text).toContain("Use pnpm.");
    expect(body.text).not.toContain("Do outro");
    expect(body.truncated).toBe(false);
  });

  it("depois de um clone numa subpasta devolve o dele, e com `known` so o que falta", async () => {
    const { url } = await start();
    const clone = (name: string) => call(url, "bash", { command: `mkdir -p '${name}/.git' && echo 'regra de ${name}' > '${name}/AGENTS.md'` });
    await clone("um & dois");

    const first = (await (await get(url)).json()) as { text: string; files: string[] };
    const known = `?known=${encodeURIComponent("um & dois/AGENTS.md")}`;

    expect(first.files).toEqual(["um & dois/AGENTS.md"]);
    expect(first.text).toContain("regra de um & dois");
    expect((await get(url, { query: known })).status).toBe(204);

    await clone("tres");

    expect(((await (await get(url, { query: known })).json()) as { files: string[] }).files).toEqual(["tres/AGENTS.md"]);
  });

  it("no computador do dono nao procura nas subpastas: la estao os outros projetos dele", async () => {
    const { url } = await start({ layout: { kind: "local", folder: root }, stateRoot: join(root, ".estado") });
    await call(url, "bash", { command: "mkdir -p outro/.git && echo 'regra do outro' > outro/AGENTS.md" });

    expect((await get(url)).status).toBe(204);
  });
});

describe("o estado do box", { timeout: BOX_TEST_TIMEOUT_MS }, () => {
  it("o diario e as posses ficam em `.box/`, fora da pasta de qualquer projeto", async () => {
    const { url } = await start();

    await call(url, "ls", {}, { key: "run-1:call-1" });

    expect((await readdir(join(root, ".box"))).sort()).toEqual(["home", "journal", "posses", "spill"]);
    expect(await readdir(join(root, ".box/posses"))).toEqual(["proj-a.json"]);
    expect(await readdir(join(root, "proj-a"))).toEqual([]);
  });

  it("a varredura da subida tira so o que esta parado alem do prazo", async () => {
    const { url } = await start();
    await call(url, "ls", {}, { key: "run-1:call-1" });
    await call(url, "ls", {}, { key: "run-2:call-1", token: token({ runId: "run-2", projectId: "proj-b" }) });
    const paths = statePaths(root);
    const [old] = await readdir(paths.journal);
    const longAgo = new Date(Date.now() - 10 * 24 * 3600_000);
    await utimes(join(paths.journal, old as string), longAgo, longAgo);

    const removed = await sweepState(paths, 7 * 24 * 3600_000, Date.now());

    expect(removed).toBe(1);
    expect(await readdir(paths.journal)).toHaveLength(1);
  });
});

describe("a conexao fechada no meio de uma resposta nao derruba o processo", { timeout: BOX_TEST_TIMEOUT_MS }, () => {
  it("um cliente que corta a requisicao com o socket nao deixa um erro sem tratamento", async () => {
    const { url } = await start();
    const port = new URL(url).port;

    await new Promise<void>((resolve) => {
      const request = httpRequest({ host: "127.0.0.1", port, path: "/mcp", method: "POST", headers: { ...MCP_HEADERS, authorization: `Bearer ${token()}`, "idempotency-key": "run-1:call-9" } });
      request.on("error", () => resolve());
      request.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "bash", arguments: { command: "sleep 0.3; echo fim" } } }));
      request.end();
      setTimeout(() => request.destroy(), 100);
    });
    await sleep(600);

    expect((await call(url, "bash", { command: "sleep 0.3; echo fim" }, { key: "run-1:call-9" })).text).toContain("fim");
  });
});

describe("a saida pelo proxy da lista (ADR 0084)", { timeout: BOX_TEST_TIMEOUT_MS }, () => {
  const PROXY = "http://10.43.0.200:3128";
  const SHOW = 'echo "$HTTP_PROXY|$HTTPS_PROXY|$http_proxy|$https_proxy|$npm_config_proxy|$npm_config_https_proxy|$NODE_USE_ENV_PROXY|$NO_PROXY|$no_proxy"';
  const env = { PATH: process.env.PATH, HOME: "/nao-existe", HTTPS_PROXY: "http://do-ambiente:1" };

  it("o terminal recebe o proxy nas variaveis usuais, maiusculas e minusculas, com o loopback de fora", async () => {
    const { url } = await start({ env, egressProxy: PROXY });

    const local = "localhost,127.0.0.1,::1";
    expect((await call(url, "bash", { command: SHOW })).text.trim()).toBe([PROXY, PROXY, PROXY, PROXY, PROXY, PROXY, "1", local, local].join("|"));
  });

  it("sem proxy configurado nada muda: as variaveis de proxy do ambiente nao chegam ao terminal", async () => {
    const { url } = await start({ env });

    expect((await call(url, "bash", { command: SHOW })).text.trim()).toBe("||||||||");
  });

  it("o modelo fica sabendo da lista, e de onde ela muda, so quando ha proxy", async () => {
    const { box } = await start({ env, egressProxy: PROXY });
    const { box: direct } = await start({ env });

    expect(box.instructions).toContain("EGRESS_ALLOWED_HOSTS");
    expect(direct.instructions).not.toContain("EGRESS_ALLOWED_HOSTS");
  });
});
