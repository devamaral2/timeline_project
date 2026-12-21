import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createMcpCapability, type McpCapabilityOptions, type McpUpdate } from "./capability";
import { parseMcpConfig, type McpServerSpec } from "./config";
import { loadPiMcp } from "./pi-mcp";
import { ToolListCache } from "./tool-list-cache";
import { type FakeHttpServer, startFakeHttpMcp } from "./testing/fake-http-server";

const FAKE_STDIO = resolve(__dirname, "testing/fake-stdio-server.mjs");

const specsOf = async (servers: Record<string, unknown>): Promise<McpServerSpec[]> => [
  ...parseMcpConfig({ mcpServers: servers }, (await loadPiMcp()).validateMcpServerConfig).values(),
];

const text = (value: string) => ({ content: [{ type: "text", text: value }] });

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
});

/** Monta a capability e registra o `dispose` para o fim do teste. */
async function mount(options: Partial<McpCapabilityOptions> & Pick<McpCapabilityOptions, "servers">) {
  const updates: McpUpdate[] = [];
  const capability = await createMcpCapability({ env: {}, onUpdate: (update) => updates.push(update), closeTimeoutMs: 1000, ...options });
  cleanup.push(async () => capability.dispose?.());
  const tool = (name: string) => {
    const found = capability.tools?.find((candidate) => candidate.name === name);
    if (!found) throw new Error(`no tool ${name}; has ${capability.tools?.map((candidate) => candidate.name).join(", ")}`);
    return found;
  };
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await tool(name).execute("call-1", args, new AbortController().signal);
    return result.content.map((block) => (block.type === "text" ? block.text : `<${block.type}>`)).join("\n");
  };
  return { capability, updates, tool, call };
}

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
async function waitUntilDead(...pids: number[]): Promise<void> {
  const deadline = Date.now() + 5000;
  while (pids.some(isAlive)) {
    if (Date.now() > deadline) throw new Error(`still alive: ${pids.filter(isAlive).join(", ")}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

describe("o cliente MCP por HTTP", () => {
  let fake: FakeHttpServer;
  const echo = { name: "echo", description: "Devolve o texto.", inputSchema: { type: "object", properties: { text: { type: "string" } } }, call: (args: Record<string, unknown>) => text(`eco: ${String(args.text)}`) };
  const big = { name: "big", call: () => text("y".repeat(60_000)) };
  const failing = { name: "boom", call: () => ({ content: [{ type: "text", text: "quebrou" }], isError: true }) };

  const start = async () => {
    fake = await startFakeHttpMcp([echo, big, failing]);
    cleanup.push(() => fake.close());
    return fake;
  };

  it("com uma lista de tools permitidas por servidor, so elas entram (o nome e o do servidor, antes do prefixo)", async () => {
    const { url } = await start();
    const other = await startFakeHttpMcp([{ name: "echo", call: () => text("outro") }, { name: "wipe", call: () => text("apagou") }]);
    cleanup.push(() => other.close());
    const { capability, updates } = await mount({
      servers: await specsOf({ fake: { url }, other: { url: other.url } }),
      allowTools: { fake: ["echo", "big"] },
    });

    // `boom` fica de fora do primeiro servidor; o segundo nao tem entrada na lista e entrega tudo.
    expect(capability.tools?.map((tool) => tool.name).sort()).toEqual(["mcp__fake__big", "mcp__fake__echo", "mcp__other__echo", "mcp__other__wipe"]);
    expect(updates).toContainEqual({ type: "mcp.connected", server: "fake", tools: 2 });
    expect(updates).toContainEqual({ type: "mcp.connected", server: "other", tools: 2 });
  });

  it("a tool que o servidor nao declara so de leitura (`readOnlyHint`) nao se repete depois de uma queda e conta como escrita (P8)", async () => {
    const server = await startFakeHttpMcp([
      { name: "read", annotations: { readOnlyHint: true }, call: () => text("lido") },
      { name: "send", call: () => text("enviado") },
      { name: "wipe", annotations: { readOnlyHint: false, destructiveHint: true }, call: () => text("apagado") },
    ]);
    cleanup.push(() => server.close());
    const { capability, tool } = await mount({ servers: await specsOf({ ext: { url: server.url } }) });

    expect(tool("mcp__ext__read").replay).toBeUndefined();
    expect(tool("mcp__ext__send").replay).toBe("never");
    expect(tool("mcp__ext__wipe").replay).toBe("never");
    expect([...(capability as { writeTools?: ReadonlySet<string> }).writeTools ?? []].sort()).toEqual(["mcp__ext__send", "mcp__ext__wipe"]);
  });

  it("num servidor `readOnly: true` as tools sem anotacao se repetem depois de uma queda; `readOnlyHint: false` continua escrita", async () => {
    const server = await startFakeHttpMcp([
      { name: "search", call: () => text("achou") },
      { name: "read", annotations: { readOnlyHint: true }, call: () => text("lido") },
      { name: "wipe", annotations: { readOnlyHint: false }, call: () => text("apagado") },
    ]);
    cleanup.push(() => server.close());
    const { capability, tool } = await mount({ servers: await specsOf({ ext: { url: server.url, readOnly: true } }) });

    expect(tool("mcp__ext__search").replay).toBeUndefined();
    expect(tool("mcp__ext__read").replay).toBeUndefined();
    expect(tool("mcp__ext__wipe").replay).toBe("never");
    expect([...(capability as { writeTools?: ReadonlySet<string> }).writeTools ?? []]).toEqual(["mcp__ext__wipe"]);
  });

  it("lista as tools do servidor com o nome mcp__<servidor>__<tool>, chama uma e anuncia a conexao", async () => {
    const { url } = await start();
    const { tool, call, updates } = await mount({ servers: await specsOf({ fake: { url, description: "Servidor falso." } }) });

    expect(tool("mcp__fake__echo")).toMatchObject({ description: "Devolve o texto." });
    expect(await call("mcp__fake__echo", { text: "oi" })).toBe("eco: oi");
    expect(updates).toEqual([{ type: "mcp.connected", server: "fake", tools: 3 }]);
  });

  it("corta a saida acima de 20 KB, mantendo o comeco e o fim, e diz como pedir menos", async () => {
    const { url } = await start();
    const { call } = await mount({ servers: await specsOf({ fake: { url } }) });

    const out = await call("mcp__fake__big");

    expect(Buffer.byteLength(out)).toBeLessThan(21 * 1024);
    expect(out).toContain("truncated");
    expect(out).toMatch(/Ask for less/);
  });

  it("uma saida de ate 20 KB passa inteira", async () => {
    fake = await startFakeHttpMcp([{ name: "mid", call: () => text("z".repeat(15_000)) }]);
    cleanup.push(() => fake.close());
    const { call } = await mount({ servers: await specsOf({ fake: { url: fake.url } }) });

    expect(await call("mcp__fake__mid")).toBe("z".repeat(15_000));
  });

  it("isError do servidor vira erro da tool, com o texto dele", async () => {
    const { url } = await start();
    const { tool } = await mount({ servers: await specsOf({ fake: { url } }) });

    await expect(tool("mcp__fake__boom").execute("c", {}, new AbortController().signal)).rejects.toThrow("quebrou");
  });

  it("manda os cabecalhos da configuracao, com o ${VAR} trocado pelo ambiente", async () => {
    const { url, headers } = await start();
    await mount({ servers: await specsOf({ fake: { url, headers: { "x-api-key": "${FAKE_KEY}" } } }), env: { FAKE_KEY: "chave-1" } });

    expect(headers.length).toBeGreaterThan(0);
    expect(headers.every((sent) => sent["x-api-key"] === "chave-1")).toBe(true);
  });

  it("as tools de um servidor sem prefixo entram com o nome que ele deu", async () => {
    const { url } = await start();
    const { tool } = await mount({ servers: await specsOf({ app: { url, prefixTools: false } }) });

    expect(tool("echo").name).toBe("echo");
  });

  it("dois servidores no mesmo nome de tool nao se atropelam", async () => {
    const a = await startFakeHttpMcp([echo]);
    const b = await startFakeHttpMcp([echo]);
    cleanup.push(() => a.close(), () => b.close());
    const { capability } = await mount({ servers: await specsOf({ a: { url: a.url }, b: { url: b.url } }) });

    expect(capability.tools?.map((tool) => tool.name).sort()).toEqual(["mcp__a__echo", "mcp__b__echo"]);
  });
});

describe("servidor indisponivel", () => {
  it("variavel faltando: o servidor fica de fora, com capability.unavailable e o nome da variavel, e os outros seguem", async () => {
    const ok = await startFakeHttpMcp([{ name: "echo", call: () => text("oi") }]);
    cleanup.push(() => ok.close());
    const { capability, updates, call } = await mount({
      servers: await specsOf({ exa: { url: "https://mcp.exa.example/mcp", headers: { "x-api-key": "${EXA_API_KEY}" } }, ok: { url: ok.url } }),
      env: { UNRELATED_SECRET: "nao-pode-vazar" },
    });

    expect(updates).toContainEqual({ type: "capability.unavailable", name: "mcp:exa", reason: "missing_env: EXA_API_KEY" });
    expect(capability.tools?.map((tool) => tool.name)).toEqual(["mcp__ok__echo"]);
    expect(await call("mcp__ok__echo")).toBe("oi");
    expect(JSON.stringify(updates)).not.toContain("nao-pode-vazar");
  });

  it("servidor fora do ar: capability.unavailable com o motivo, sem lancar", async () => {
    const closed = await freePort();
    const { capability, updates } = await mount({ servers: await specsOf({ down: { url: `http://127.0.0.1:${closed}/mcp` } }) });

    expect(capability.tools).toEqual([]);
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({ type: "capability.unavailable", name: "mcp:down" });
    expect((updates[0] as { reason: string }).reason).toMatch(/^connect_failed: /);
  });

  it("servidor que nao responde no prazo vira timeout", async () => {
    const silent = await listenSilently();
    cleanup.push(() => new Promise((resolve) => silent.server.close(resolve)));
    const started = Date.now();

    const { updates } = await mount({ servers: await specsOf({ slow: { url: `http://127.0.0.1:${silent.port}/mcp` } }), connectTimeoutMs: 300 });

    expect(Date.now() - started).toBeLessThan(3000);
    expect(updates).toEqual([{ type: "capability.unavailable", name: "mcp:slow", reason: "timeout" }]);
  });

  it("o motivo nunca traz o valor de uma variavel", async () => {
    const closed = await freePort();
    const { updates } = await mount({
      servers: await specsOf({ down: { url: `http://127.0.0.1:${closed}/mcp`, headers: { authorization: "Bearer ${SECRET_TOKEN}" } } }),
      env: { SECRET_TOKEN: "s3cr3t-token-value" },
    });

    expect(JSON.stringify(updates)).not.toContain("s3cr3t-token-value");
  });

  it("cancelar durante a conexao encerra sem deixar processo", async () => {
    const controller = new AbortController();
    const silent = await listenSilently();
    cleanup.push(() => new Promise((resolve) => silent.server.close(resolve)));
    const pending = mount({ servers: await specsOf({ slow: { url: `http://127.0.0.1:${silent.port}/mcp` } }), signal: controller.signal, connectTimeoutMs: 30_000 });

    controller.abort(new Error("cancelado"));

    await expect(pending).rejects.toThrow("cancelado");
  });
});

describe("o cliente MCP por stdio", () => {
  const stdio = { command: process.execPath, args: [FAKE_STDIO] };

  it("lista e chama as tools, e corta a saida acima de 20 KB", async () => {
    const { call, capability } = await mount({ servers: await specsOf({ proc: stdio }) });

    expect(capability.tools?.map((tool) => tool.name).sort()).toEqual(["mcp__proc__big", "mcp__proc__echo", "mcp__proc__env", "mcp__proc__hang", "mcp__proc__pids"]);
    expect(await call("mcp__proc__echo", { text: "oi" })).toBe("eco: oi");
    expect(Buffer.byteLength(await call("mcp__proc__big"))).toBeLessThan(21 * 1024);
  });

  it("o processo nao herda o ambiente do worker, so o que a configuracao declara", async () => {
    process.env.WORKER_SECRET_FOR_TEST = "nao-herdar";
    cleanup.push(async () => void delete process.env.WORKER_SECRET_FOR_TEST);
    process.env.FREE_MODEL_API_KEY = "chave-da-conferencia";
    cleanup.push(async () => void delete process.env.FREE_MODEL_API_KEY);
    const { call } = await mount({ servers: await specsOf({ proc: { ...stdio, env: { DECLARED: "${DECLARED_VALUE}" } } }), env: { DECLARED_VALUE: "ok-1" } });

    expect(await call("mcp__proc__env", { name: "WORKER_SECRET_FOR_TEST" })).toBe("");
    expect(await call("mcp__proc__env", { name: "FREE_MODEL_API_KEY" })).toBe("");
    expect(await call("mcp__proc__env", { name: "DECLARED" })).toBe("ok-1");
  });

  it("dispose encerra o servidor e o processo neto dele", async () => {
    const { call, capability } = await mount({ servers: await specsOf({ proc: stdio }) });
    const { server, grandchild } = JSON.parse(await call("mcp__proc__pids")) as { server: number; grandchild: number };
    expect(isAlive(server) && isAlive(grandchild)).toBe(true);

    await capability.dispose?.();

    await waitUntilDead(server, grandchild);
  });

  it("dispose duas vezes e inofensivo", async () => {
    const { capability } = await mount({ servers: await specsOf({ proc: stdio }) });

    await capability.dispose?.();
    await capability.dispose?.();
  });

  it("cancelar uma chamada que nao volta aborta a chamada, e o dispose ainda limpa a arvore", async () => {
    const { tool, call, capability } = await mount({ servers: await specsOf({ proc: stdio }) });
    const { server, grandchild } = JSON.parse(await call("mcp__proc__pids")) as { server: number; grandchild: number };
    const controller = new AbortController();

    const hung = tool("mcp__proc__hang").execute("c", {}, controller.signal);
    controller.abort(new Error("cancelado"));

    await expect(hung).rejects.toThrow();
    await capability.dispose?.();
    await waitUntilDead(server, grandchild);
  });

  it("se a montagem falha depois de conectar, os processos que ja subiram morrem", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mcp-pids-"));
    cleanup.push(() => rm(dir, { recursive: true, force: true }));
    const pidFile = join(dir, "pids.json");
    const servers = await specsOf({ proc: { ...stdio, env: { FAKE_PID_FILE: "${PID_FILE}" } } });

    const mounting = createMcpCapability({
      servers,
      env: { PID_FILE: pidFile },
      closeTimeoutMs: 1000,
      onUpdate: (update) => {
        if (update.type === "mcp.connected") throw new Error("o socket fechou");
      },
    });

    await expect(mounting).rejects.toThrow("o socket fechou");
    const { server, grandchild } = JSON.parse(await readFile(pidFile, "utf8")) as { server: number; grandchild: number };
    await waitUntilDead(server, grandchild);
  });

  it("um comando que nao existe vira capability.unavailable", async () => {
    const { updates } = await mount({ servers: await specsOf({ nope: { command: "/nao/existe/mcp-server" } }) });

    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({ type: "capability.unavailable", name: "mcp:nope" });
  });
});

describe("a lista de tools em memoria", () => {
  it("fica por 10 minutos: a execucao seguinte nao pergunta de novo, e depois do prazo pergunta", async () => {
    const fake = await startFakeHttpMcp([{ name: "echo", call: () => text("oi") }]);
    cleanup.push(() => fake.close());
    let now = 1_000_000;
    const cache = new ToolListCache(() => now);
    const servers = await specsOf({ fake: { url: fake.url } });

    await mount({ servers, cache });
    expect(fake.listCalls()).toBe(1);

    now += 9 * 60_000;
    const second = await mount({ servers, cache });
    expect(fake.listCalls()).toBe(1);
    expect(second.tool("mcp__fake__echo")).toBeDefined();
    expect(await second.call("mcp__fake__echo")).toBe("oi");

    now += 2 * 60_000;
    await mount({ servers, cache });
    expect(fake.listCalls()).toBe(2);
  });

  it("a lista de um servidor com outra URL ou outro cabecalho nao serve a este", async () => {
    const a = await startFakeHttpMcp([{ name: "one", call: () => text("1") }]);
    const b = await startFakeHttpMcp([{ name: "two", call: () => text("2") }]);
    cleanup.push(() => a.close(), () => b.close());
    const cache = new ToolListCache(() => 0);

    await mount({ servers: await specsOf({ fake: { url: a.url } }), cache });
    const second = await mount({ servers: await specsOf({ fake: { url: b.url } }), cache });

    expect(second.capability.tools?.map((tool) => tool.name)).toEqual(["mcp__fake__two"]);
  });
});

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

/** Aceita a conexao e nunca responde. */
async function listenSilently(): Promise<{ server: Server; port: number }> {
  const sockets = new Set<import("node:net").Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => {});
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const close = server.close.bind(server);
  server.close = ((callback?: () => void) => {
    for (const socket of sockets) socket.destroy();
    return close(callback);
  }) as Server["close"];
  return { server, port: (server.address() as { port: number }).port };
}
