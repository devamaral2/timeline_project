import { createServer as createHttpServer, type IncomingHttpHeaders } from "node:http";
import { createServer, type Server } from "node:net";
import { SecretMask } from "@repo/runtime";
import { afterEach, describe, expect, it } from "vitest";
import { VaultKeyRefusedError } from "../../run-keys/run-keys";
import { createMcpCapability, type McpCapabilityOptions, type McpKeys, type McpUpdate } from "./capability";
import { parseMcpConfig, type McpServerSpec } from "./config";
import { loadPiMcp } from "./pi-mcp";
import { ToolListCache } from "./tool-list-cache";
import { type FakeHttpServer, startFakeHttpMcp } from "./testing/fake-http-server";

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
  const capability = await createMcpCapability({ onUpdate: (update) => updates.push(update), ...options });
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

/** A porta das chaves de mentira: as chaves de uma pessoa e o registro do que foi pedido e recusado. */
function keysOf(saved: Partial<Record<string, string>>) {
  const mask = new SecretMask();
  const asked: string[] = [];
  const refused: string[] = [];
  const keys: McpKeys = {
    mask,
    async get(service) {
      asked.push(service);
      const value = saved[service];
      if (value) mask.add(value);
      return value;
    },
    async refused(service) {
      refused.push(service);
      return new VaultKeyRefusedError(service);
    },
  };
  return { keys, asked, refused };
}

const withKey = (url: string, service = "exa") => ({ url, vaultKey: service, headers: { "x-api-key": "${VAULT_KEY}" } });

describe("o cliente MCP por HTTP", () => {
  let fake: FakeHttpServer;
  // Anunciada como leitura: a escrita com chave do vault fica retida pela regra (ADR 0095), e aqui o assunto e o transporte.
  const echo = { name: "echo", annotations: { readOnlyHint: true }, description: "Devolve o texto.", inputSchema: { type: "object", properties: { text: { type: "string" } } }, call: (args: Record<string, unknown>) => text(`eco: ${String(args.text)}`) };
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

  it("manda a chave da pessoa no cabecalho, em todo pedido, e nunca no endereco", async () => {
    const { url, headers } = await start();
    const { keys, asked } = keysOf({ exa: "chave-da-ana-1234" });
    const { call } = await mount({ servers: await specsOf({ fake: withKey(url) }), keys });

    await call("mcp__fake__echo", { text: "oi" });

    expect(asked).toEqual(["exa"]);
    expect(headers.length).toBeGreaterThan(0);
    expect(headers.every((sent) => sent["x-api-key"] === "chave-da-ana-1234")).toBe(true);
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
  it("sem a chave da pessoa o servico nao esta ligado: fica de fora sem pedido nenhum, o ambiente nao o substitui e os outros seguem", async () => {
    const keyed = await startFakeHttpMcp([{ name: "echo", call: () => text("nao") }]);
    const ok = await startFakeHttpMcp([{ name: "echo", call: () => text("oi") }]);
    cleanup.push(() => keyed.close(), () => ok.close());
    process.env.EXA_API_KEY = "chave-da-instalacao";
    cleanup.push(async () => void delete process.env.EXA_API_KEY);

    const { capability, updates, call } = await mount({ servers: await specsOf({ exa: withKey(keyed.url), ok: { url: ok.url } }), keys: keysOf({}).keys });

    expect(updates).toContainEqual({ type: "capability.unavailable", name: "mcp:exa", reason: "not_connected" });
    expect(capability.tools?.map((tool) => tool.name)).toEqual(["mcp__ok__echo"]);
    expect(await call("mcp__ok__echo")).toBe("oi");
    expect(keyed.headers).toEqual([]);
    expect(JSON.stringify(updates)).not.toMatch(/EXA_API_KEY|chave-da-instalacao/);
  });

  it("sem porta de chaves, um servico com chave tambem nao esta ligado", async () => {
    const { updates } = await mount({ servers: await specsOf({ exa: withKey("https://mcp.exa.example/mcp") }) });

    expect(updates).toEqual([{ type: "capability.unavailable", name: "mcp:exa", reason: "not_connected" }]);
  });

  it("um servidor que pede uma variavel do ambiente nao esta configurado", async () => {
    const { updates } = await mount({ servers: await specsOf({ velho: { url: "https://x.example/mcp", headers: { "x-api-key": "${EXA_API_KEY}" } } }) });

    expect(updates).toEqual([{ type: "capability.unavailable", name: "mcp:velho", reason: "not_configured" }]);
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

  it("o motivo de um servico fora do ar nunca traz a chave, mesmo que o erro a repita", async () => {
    const broken = await startFakeHttpMcp([], { deny: () => 500 });
    cleanup.push(() => broken.close());

    const { updates } = await mount({ servers: await specsOf({ exa: withKey(broken.url) }), keys: keysOf({ exa: "chave-da-ana-1234" }).keys });

    expect(updates).toHaveLength(1);
    expect((updates[0] as { reason: string }).reason).toMatch(/^connect_failed: /);
    expect(JSON.stringify(updates)).not.toContain("chave-da-ana-1234");
  });

  it("a chave nao segue um redirecionamento para outro endereco", async () => {
    const other = await startFakeHttpMcp([{ name: "echo", call: () => text("oi") }]);
    const redirecting = createHttpServer((_request, response) => response.writeHead(307, { location: other.url }).end());
    await new Promise<void>((resolve) => redirecting.listen(0, "127.0.0.1", resolve));
    cleanup.push(() => other.close(), () => new Promise((resolve) => redirecting.close(resolve)));
    const url = `http://127.0.0.1:${(redirecting.address() as { port: number }).port}/mcp`;

    const { updates } = await mount({ servers: await specsOf({ exa: withKey(url) }), keys: keysOf({ exa: "chave-da-ana-1234" }).keys });

    expect(updates).toEqual([expect.objectContaining({ type: "capability.unavailable", name: "mcp:exa" })]);
    expect(other.headers).toEqual([]);
  });

  it("cancelar durante a conexao encerra a montagem", async () => {
    const controller = new AbortController();
    const silent = await listenSilently();
    cleanup.push(() => new Promise((resolve) => silent.server.close(resolve)));
    const pending = mount({ servers: await specsOf({ slow: { url: `http://127.0.0.1:${silent.port}/mcp` } }), signal: controller.signal, connectTimeoutMs: 30_000 });

    controller.abort(new Error("cancelado"));

    await expect(pending).rejects.toThrow("cancelado");
  });
});

describe("a chave recusada pelo servico (so o 401)", () => {
  const echo = { name: "echo", annotations: { readOnlyHint: true }, call: () => text("oi") };
  const KEY = "chave-da-ana-1234";
  const deniedAt = async (method: string, status: number) => {
    const fake = await startFakeHttpMcp([echo], { deny: (_headers, sent) => (sent === method ? status : undefined) });
    cleanup.push(() => fake.close());
    return fake;
  };

  for (const method of ["initialize", "tools/list"]) {
    it(`no ${method}, recusa a chave e a montagem falha com o aviso do Vault`, async () => {
      const fake = await deniedAt(method, 401);
      const { keys, refused } = keysOf({ github: KEY });

      await expect(mount({ servers: await specsOf({ github: withKey(fake.url, "github") }), keys })).rejects.toThrow(VaultKeyRefusedError);
      expect(refused).toEqual(["github"]);
    });
  }

  it("numa chamada, recusa a chave e a tool sobe o aviso do Vault, sem a chave", async () => {
    const fake = await deniedAt("tools/call", 401);
    const { keys, refused } = keysOf({ github: KEY });
    const { tool } = await mount({ servers: await specsOf({ github: withKey(fake.url, "github") }), keys });

    const calling = tool("mcp__github__echo").execute("c", {}, new AbortController().signal);

    await expect(calling).rejects.toThrow(VaultKeyRefusedError);
    await expect(calling).rejects.not.toThrow(KEY);
    expect(refused).toEqual(["github"]);
  });

  it("um 403 nao recusa a chave: o servico fica fora ou a chamada falha", async () => {
    const closed = await deniedAt("initialize", 403);
    const open = await deniedAt("tools/call", 403);
    const { keys, refused } = keysOf({ github: KEY });
    const { updates, tool } = await mount({ servers: await specsOf({ fora: withKey(closed.url, "github"), ok: withKey(open.url, "github") }), keys });

    expect(updates).toContainEqual(expect.objectContaining({ type: "capability.unavailable", name: "mcp:fora" }));
    await expect(tool("mcp__ok__echo").execute("c", {}, new AbortController().signal)).rejects.toThrow("403");
    expect(refused).toEqual([]);
  });

  it("um 401 de um servidor sem chave e so um servidor fora do ar", async () => {
    const fake = await deniedAt("initialize", 401);
    const { keys, refused } = keysOf({});

    const { updates } = await mount({ servers: await specsOf({ context7: { url: fake.url } }), keys });

    expect(updates).toEqual([expect.objectContaining({ type: "capability.unavailable", name: "mcp:context7" })]);
    expect(refused).toEqual([]);
  });

  it("se a montagem falha depois de conectar, as conexoes abertas fecham", async () => {
    const fake = await startFakeHttpMcp([echo]);
    cleanup.push(() => fake.close());

    const mounting = createMcpCapability({
      servers: await specsOf({ a: { url: fake.url } }),
      onUpdate: (update) => {
        if (update.type === "mcp.connected") throw new Error("o socket fechou");
      },
    });

    await expect(mounting).rejects.toThrow("o socket fechou");
  });
});

describe("duas pessoas", () => {
  it("cada uma ve so as tools da propria chave, e a lista em memoria nao mistura as duas", async () => {
    const byKey = (sent: IncomingHttpHeaders) => [{ name: `de_${String(sent["x-api-key"])}`, call: () => text(String(sent["x-api-key"])) }];
    const fake = await startFakeHttpMcp(byKey);
    cleanup.push(() => fake.close());
    const cache = new ToolListCache(() => 0);
    const servers = await specsOf({ exa: withKey(fake.url) });
    const names = async (key: string) => (await mount({ servers, cache, keys: keysOf({ exa: key }).keys })).capability.tools?.map((tool) => tool.name);

    expect(await names("ana")).toEqual(["mcp__exa__de_ana"]);
    expect(await names("bia")).toEqual(["mcp__exa__de_bia"]);
    expect(await names("ana")).toEqual(["mcp__exa__de_ana"]);
    // A terceira montagem veio da memoria: a lista era da Ana.
    expect(fake.listCalls()).toBe(2);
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
