import { systemSeenBy } from "@repo/agents/runtime/testing";
import { afterEach, describe, expect, it } from "vitest";
import { startFakeHttpMcp, type FakeHttpServer } from "./mcp/testing/fake-http-server";
import { parseMcpConfig, type McpServerSpec } from "./mcp/config";
import { loadPiMcp } from "./mcp/pi-mcp";
import type { McpRuntime } from "./mcp/runtime";
import { ToolListCache } from "./mcp/tool-list-cache";
import { createRoleCatalog, loadRoleCatalog, resolveRoleCompaction } from "./roles/catalog";
import { createSkillCatalog, type Skill } from "./skills/skills";
import { RawClient, type RunningService, startOf, startTestService, text, tool } from "./testing";

let running: RunningService | undefined;
const fakes: FakeHttpServer[] = [];
afterEach(async () => {
  await running?.close();
  running = undefined;
  for (const fake of fakes.splice(0)) await fake.close();
});

type Seen = ReturnType<typeof systemSeenBy>;

/** Roda uma execucao de uma resposta so e devolve o que o modelo viu (prompt e tools) e o que o servico mandou. */
async function run(start: Parameters<typeof startOf>[0], options: Parameters<typeof startTestService>[0] = {}) {
  running = await startTestService({ persistedTimeoutMs: 2000, ...options });
  let seen: Seen | undefined;
  running.faux.faux.setResponses([
    ((context: Parameters<typeof systemSeenBy>[0]) => {
      seen = systemSeenBy(context);
      return running?.faux.ai.fauxAssistantMessage("pronto");
    }) as never,
  ]);
  const client = await RawClient.connect(running.url);
  client.send(startOf(start));
  const end = await client.untilEnd();
  return { client, end, seen: seen as Seen, updates: client.of("update").map((message) => message.update) };
}

/** Os seis servidores do catalogo, cada um numa variavel de ambiente que falta: o servico os tenta e diz `missing_env`, sem rede nem processo. */
async function missingEnvRuntime(overrides: Record<string, unknown> = {}): Promise<McpRuntime> {
  const names = ["exa", "context7", "firecrawl", "playwright", "github", "ai-memory"];
  const servers = Object.fromEntries(names.map((name) => [name, { url: `\${${name.replace("-", "_").toUpperCase()}_URL}` }]));
  const specs: Map<string, McpServerSpec> = parseMcpConfig({ mcpServers: { ...servers, ...overrides } }, (await loadPiMcp()).validateMcpServerConfig);
  return { specs, env: {}, cache: new ToolListCache(), connectTimeoutMs: 1500, closeTimeoutMs: 500 };
}

const unavailableOf = (updates: { type: string; name?: string }[]) => updates.filter((update) => update.type === "capability.unavailable").map((update) => update.name);

describe("o papel do start: o que o modelo recebe", () => {
  it("organizador: as instrucoes do papel abrem o prompt e so as tools do organizador (sem internet, sem sub-agente)", async () => {
    const { end, seen, updates } = await run({ role: "organizador" });

    expect(end).toMatchObject({ reason: "done" });
    expect(seen.text.startsWith(loadRoleCatalog().get("organizador").instructions)).toBe(true);
    expect(seen.tools).toEqual(["ask_user"]);
    // Sem o MCP do app configurado neste servico de teste, o papel segue sem as tools do app e o worker fica sabendo.
    expect(updates).toContainEqual({ type: "capability.unavailable", name: "app", reason: "not_configured" });
    expect(updates.some((update) => update.type === "role.applied")).toBe(false);
  });

  it("researcher: as tools do organizador, a internet e o sub-agente; as instrucoes do papel vem antes das das capabilities", async () => {
    const { seen, updates } = await run({ role: "researcher" });

    expect(seen.tools).toEqual(["ask_user", "codemode", "read_skill", "run_sub_agent", "web_read", "web_search"].filter((name) => seen.tools.includes(name)));
    expect(seen.tools).toEqual(expect.arrayContaining(["ask_user", "run_sub_agent", "web_read"]));
    const role = seen.text.indexOf(loadRoleCatalog().get("researcher").instructions);
    const web = seen.text.indexOf("You can reach the public web");
    const ask = seen.text.indexOf("Tool ask_user");
    expect(role).toBe(0);
    expect(web).toBeGreaterThan(role);
    // A ordem das capabilities e a do catalogo (ask-user antes de web-access), nao a ordem de quem pediu.
    expect(ask).toBeGreaterThan(role);
    expect(ask).toBeLessThan(web);
    expect(updates).toContainEqual({ type: "capability.unavailable", name: "mcp", reason: "not_configured" });
  });

  it("o papel vale mais que o resto do start: capabilities, instrucoes e limite de turnos do worker sao ignorados", async () => {
    const { seen } = await run({ role: "organizador", capabilities: ["web-access", "sub-agent"], instructions: "INSTRUCAO DO WORKER", maxTurns: 1 });

    expect(seen.tools).toEqual(["ask_user"]);
    expect(seen.text).not.toContain("INSTRUCAO DO WORKER");
  });

  it("coder sem o box roda como researcher: role.applied diz por que e o prompt avisa que nao ha arquivos", async () => {
    const { end, seen, updates } = await run({ role: "coder" });

    expect(end).toMatchObject({ reason: "done" });
    expect(updates).toContainEqual({ type: "role.applied", requested: "coder", applied: "researcher", reason: "no_workspace" });
    expect(seen.text.startsWith(loadRoleCatalog().get("researcher").instructions)).toBe(true);
    expect(seen.text).toContain("não tem acesso a arquivos nem a um shell");
    expect(seen.text).not.toContain("# Papel: coder");
    expect(seen.tools).toEqual(expect.arrayContaining(["run_sub_agent", "web_read"]));
  });

  it("coder com o box roda como coder, sem role.applied", async () => {
    const { seen, updates } = await run({ role: "coder" }, { roleEnvironment: { workspace: true } });

    expect(seen.text.startsWith(loadRoleCatalog().get("coder").instructions)).toBe(true);
    expect(updates.some((update) => update.type === "role.applied")).toBe(false);
  });

  it("sem papel no start, vale o que o worker mandou (o caminho de antes dos papeis)", async () => {
    const { seen } = await run({ capabilities: ["web-access"], instructions: "Seja breve." });

    expect(seen.text.startsWith("Seja breve.")).toBe(true);
    expect(seen.tools).toEqual(expect.arrayContaining(["web_read"]));
    expect(seen.tools).not.toContain("ask_user");
  });
});

describe("o papel do start: o app", () => {
  it("com o MCP do app e o token da execucao, as tools do app entram sem prefixo, depois das instrucoes do papel", async () => {
    const app = await startFakeHttpMcp([{ name: "create_task", description: "Create a task", call: () => text("ok") }]);
    fakes.push(app);

    const { seen, updates } = await run({ role: "organizador", mcpToken: "token" }, { appMcpUrl: app.url });

    expect(seen.tools).toEqual(["ask_user", "create_task"]);
    expect(seen.text.indexOf("You work on the user's own timeline")).toBeGreaterThan(seen.text.indexOf("# Papel: organizador"));
    expect(unavailableOf(updates)).toEqual([]);
  });

  it("com o MCP do app mas sem o token, o papel segue sem as tools do app e diz no_token (o worker sem o segredo da execucao)", async () => {
    const app = await startFakeHttpMcp([{ name: "create_task", call: () => text("ok") }]);
    fakes.push(app);

    const { end, seen, updates } = await run({ role: "organizador" }, { appMcpUrl: app.url });

    expect(end).toMatchObject({ reason: "done" });
    expect(seen.tools).toEqual(["ask_user"]);
    expect(updates).toContainEqual({ type: "capability.unavailable", name: "app", reason: "no_token" });
  });
});

describe("o papel do start: os servidores MCP", () => {
  it("cada papel conecta so os servidores dele (McpRuntime.serversFor vem do catalogo)", async () => {
    const mcp = await missingEnvRuntime();

    const organizador = await run({ role: "organizador" }, { mcp });
    await running?.close();
    const researcher = await run({ role: "researcher" }, { mcp });
    await running?.close();
    const coder = await run({ role: "coder" }, { mcp, roleEnvironment: { workspace: true } });

    expect(unavailableOf(organizador.updates).filter((name) => name?.startsWith("mcp"))).toEqual([]);
    expect(unavailableOf(researcher.updates).filter((name) => name?.startsWith("mcp")).sort()).toEqual(["mcp:context7", "mcp:exa", "mcp:firecrawl"]);
    expect(unavailableOf(coder.updates).filter((name) => name?.startsWith("mcp")).sort()).toEqual(
      ["mcp:ai-memory", "mcp:context7", "mcp:exa", "mcp:firecrawl", "mcp:github", "mcp:playwright"],
    );
  });

  it("o `braid` nunca entra pela capability mcp, mesmo estando no arquivo", async () => {
    const mcp = await missingEnvRuntime({ braid: { url: `\${BRAID_URL}`, prefixTools: false } });
    const { updates } = await run({ role: "coder" }, { mcp, roleEnvironment: { workspace: true } });
    expect(unavailableOf(updates)).not.toContain("mcp:braid");
  });

  it("o `serversFor` do ambiente, quando existe, vale mais que o catalogo", async () => {
    const mcp = { ...(await missingEnvRuntime()), serversFor: () => ["github"] };
    const { updates } = await run({ role: "researcher" }, { mcp });
    expect(unavailableOf(updates).filter((name) => name?.startsWith("mcp"))).toEqual(["mcp:github"]);
  });

  it("o coder so recebe da memoria as tools de leitura", async () => {
    const memory = await startFakeHttpMcp([
      { name: "memory_query", call: () => text("achei") },
      { name: "memory_read_page", call: () => text("pagina") },
      { name: "memory_write_page", call: () => text("gravou") },
      { name: "memory_delete_page", call: () => text("apagou") },
    ]);
    fakes.push(memory);
    const mcp = await missingEnvRuntime({ "ai-memory": { url: memory.url } });

    const { seen, updates } = await run({ role: "coder" }, { mcp, roleEnvironment: { workspace: true } });

    expect(seen.tools).toEqual(expect.arrayContaining(["mcp__ai_memory__memory_query", "mcp__ai_memory__memory_read_page"]));
    expect(seen.tools.filter((name) => /write|delete/.test(name))).toEqual([]);
    expect(updates).toContainEqual({ type: "mcp.connected", server: "ai-memory", tools: 2 });
  });
});

describe("o papel do start: limites", () => {
  it("o limite de turnos do papel encerra a execucao com turn_limit", async () => {
    const real = loadRoleCatalog();
    const roles = createRoleCatalog({
      organizador: { ...real.get("organizador"), capabilities: ["teste"], maxTurns: 1 },
      researcher: real.get("researcher"),
      coder: real.get("coder"),
    });
    running = await startTestService({ persistedTimeoutMs: 2000, roles });
    running.capabilities.push({ name: "teste", tools: [tool("lookup", async () => text("achei"))] });
    const { faux, ai } = running.faux;
    faux.setResponses([
      ai.fauxAssistantMessage([ai.fauxToolCall("lookup", { text: "a" }, { id: "call-1" })], { stopReason: "toolUse" }),
      ai.fauxAssistantMessage("nunca chega"),
    ]);
    const client = await RawClient.connect(running.url);

    client.send(startOf({ role: "organizador", maxTurns: 100 }));
    const assistant = await client.untilAssistant();
    client.send({ type: "persisted", seq: assistant.seq });
    client.send({ type: "persisted", seq: assistant.seq + 1 });

    expect(await client.untilEnd()).toMatchObject({ reason: "turn_limit", message: "The run reached the limit of 1 turns" });
  });

  it("askUser false no start tira o ask-user do papel (execucao sem conversa), e o resto do papel segue", async () => {
    const { seen } = await run({ role: "researcher", askUser: false });

    expect(seen.tools).not.toContain("ask_user");
    expect(seen.tools).toEqual(expect.arrayContaining(["web_read", "run_sub_agent"]));
    expect(seen.text).not.toContain("Tool ask_user");
  });

  it("a compactacao do papel vale, e a do servico (testes) vale mais que ela", async () => {
    const coder = loadRoleCatalog().get("coder");
    expect(resolveRoleCompaction(coder, undefined)).toEqual(coder.compaction);
    expect(resolveRoleCompaction(coder, { thresholdPercent: 0.5 })).toEqual({ ...coder.compaction, thresholdPercent: 0.5 });
  });
});

describe("o papel do start: as skills do papel", () => {
  it("researcher: a lista de skills e a ultima coisa do prompt, depois das instrucoes das capabilities, e read_skill e uma tool a mais", async () => {
    const { seen } = await run({ role: "researcher" });

    const role = seen.text.indexOf(loadRoleCatalog().get("researcher").instructions);
    const ask = seen.text.indexOf("Tool ask_user");
    const web = seen.text.indexOf("You can reach the public web");
    const skills = seen.text.indexOf("<available_skills>");
    expect(role).toBe(0);
    expect(skills).toBeGreaterThan(Math.max(ask, web));
    expect(seen.text).toContain("<name>web-research</name>");
    expect(seen.tools).toContain("read_skill");
  });

  it("organizador: sem skills, sem read_skill e sem lista no prompt", async () => {
    const { seen } = await run({ role: "organizador" });

    expect(seen.tools).not.toContain("read_skill");
    expect(seen.text).not.toContain("available_skills");
  });

  it("coder sem o box roda como researcher e so tem as skills dele; com o box, as do coder", async () => {
    const withoutBox = await run({ role: "coder" });
    await running?.close();
    const withBox = await run({ role: "coder" }, { roleEnvironment: { workspace: true } });

    for (const { seen } of [withoutBox, withBox]) {
      expect(seen.tools).toContain("read_skill");
      expect(seen.text).toContain("<name>web-research</name>");
    }
  });

  it("sem papel no start (o caminho de antes dos papeis), nao ha skills", async () => {
    const { seen } = await run({ capabilities: ["web-access"], instructions: "Seja breve." });

    expect(seen.tools).not.toContain("read_skill");
  });

  it("o modelo chama read_skill e recebe o corpo da skill; uma skill de fora do papel volta como erro que diz quais existem", async () => {
    running = await startTestService({ persistedTimeoutMs: 2000 });
    const { faux, ai } = running.faux;
    let results: string[] = [];
    faux.setResponses([
      ai.fauxAssistantMessage(
        [ai.fauxToolCall("read_skill", { name: "web-research" }, { id: "s-1" }), ai.fauxToolCall("read_skill", { name: "obscura" }, { id: "s-2" })],
        { stopReason: "toolUse" },
      ),
      ((context: { messages: { role: string; content: unknown; isError?: boolean }[] }) => {
        results = context.messages.filter((message) => message.role === "toolResult").map((message) => `${message.isError ? "ERRO " : ""}${JSON.stringify(message.content)}`);
        return ai.fauxAssistantMessage("pronto");
      }) as never,
    ]);
    const client = await RawClient.connect(running.url);

    client.send(startOf({ role: "researcher" }));
    const assistant = await client.untilAssistant();
    client.send({ type: "persisted", seq: assistant.seq });
    client.send({ type: "persisted", seq: assistant.seq + 1 });
    client.send({ type: "persisted", seq: assistant.seq + 2 });
    client.send({ type: "persisted", seq: assistant.seq + 3 });
    await client.untilEnd();

    expect(results).toHaveLength(2);
    expect(results[0]).toContain("Pesquisa na web com integridade");
    expect(results[1]).toMatch(/^ERRO .*Skill \\"obscura\\" is not available in this role. Available skills: web-research/);
  });

  it("um papel que lista uma skill que nao existe derruba a partida do servico", async () => {
    const real = loadRoleCatalog();
    const roles = createRoleCatalog({ organizador: real.get("organizador"), researcher: { ...real.get("researcher"), skills: ["fantasma"] }, coder: real.get("coder") });

    await expect(startTestService({ roles })).rejects.toThrow(/lists the skill "fantasma"/);
  });

  it("um papel que lista uma skill com scripts/ sem exigir o workspace derruba a partida do servico", async () => {
    const pesada: Skill = { name: "pesada", description: "Com codigo.", dir: "/skills/pesada", hasScripts: true };
    const real = loadRoleCatalog();
    const roles = createRoleCatalog({ organizador: real.get("organizador"), researcher: { ...real.get("researcher"), skills: ["pesada"] }, coder: real.get("coder") });

    await expect(startTestService({ roles, skills: createSkillCatalog([pesada]) })).rejects.toThrow(/scripts\/ folder/);
  });
});

describe("o papel do start: o codemode", () => {
  it("researcher: a tool codemode entra, com as instrucoes depois das das capabilities e antes da lista de skills; o organizador nao a tem", async () => {
    const researcher = await run({ role: "researcher" });
    await running?.close();
    const organizador = await run({ role: "organizador" });

    expect(researcher.seen.tools).toContain("codemode");
    const web = researcher.seen.text.indexOf("You can reach the public web");
    const codemode = researcher.seen.text.indexOf("Tool codemode:");
    const skills = researcher.seen.text.indexOf("<available_skills>");
    expect(codemode).toBeGreaterThan(web);
    expect(skills).toBeGreaterThan(codemode);
    expect(researcher.seen.text).toContain("<codemode_provenance>");
    expect(organizador.seen.tools).not.toContain("codemode");
    expect(organizador.seen.text).not.toContain("Tool codemode:");
  });

  it("coder: com o box tem a tool codemode; sem o box roda como researcher e a tem do mesmo jeito", async () => {
    const withBox = await run({ role: "coder" }, { roleEnvironment: { workspace: true } });
    await running?.close();
    const withoutBox = await run({ role: "coder" });

    expect(withBox.seen.tools).toContain("codemode");
    expect(withoutBox.seen.tools).toContain("codemode");
  });

  it("o script le o app como as outras tools, com a chave `runId:toolCallId:n`, e a escrita no dominio volta recusada", async () => {
    const app = await startFakeHttpMcp([
      { name: "list_tasks", annotations: { readOnlyHint: true }, call: () => text('[{"name":"Pintar"}]') },
      { name: "create_task", call: () => text("created") },
    ]);
    fakes.push(app);
    running = await startTestService({ persistedTimeoutMs: 2000, appMcpUrl: app.url });
    const { faux, ai } = running.faux;
    let result = "";
    faux.setResponses([
      ai.fauxAssistantMessage(
        [
          ai.fauxToolCall(
            "codemode",
            { code: 'const tasks = JSON.parse(await tools.list_tasks({}));\ntry { await tools.create_task({}); } catch (error) { text(error.message); }\nreturn tasks.length;' },
            { id: "call-1" },
          ),
        ],
        { stopReason: "toolUse" },
      ),
      ((context: { messages: { role: string; content: { type: string; text?: string }[] }[] }) => {
        result = context.messages
          .filter((message) => message.role === "toolResult")
          .map((message) => message.content.map((block) => block.text ?? "").join("\n"))
          .join("\n");
        return ai.fauxAssistantMessage("pronto");
      }) as never,
    ]);
    const client = await RawClient.connect(running.url);

    client.send(startOf({ role: "researcher", mcpToken: "token" }));
    const assistant = await client.untilAssistant();
    for (let offset = 0; offset < 4; offset += 1) client.send({ type: "persisted", seq: assistant.seq + offset });
    await client.untilEnd();

    expect(result).toContain("create_task writes to the app's domain");
    expect(result).toContain("- #1 list_tasks {} ok");
    expect(result).toContain("- #2 create_task {} blocked");
    // Cada chamada MCP abre varias requisicoes HTTP com a mesma chave; so a leitura levou chave, a escrita nunca saiu do servico.
    expect([...new Set(app.headers.map((headers) => headers["idempotency-key"]).filter(Boolean))]).toEqual(["run-1:call-1:1"]);
  });
});
