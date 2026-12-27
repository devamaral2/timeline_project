import { createFauxModel, systemSeenBy } from "@repo/agents/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openTurnHost, type TurnHost } from "../chat-turn/test-host";
import { createUserBoxDirectory } from "./capabilities/box-directory";
import { defaultGeneralAgentEnvironment, type GeneralAgentEnvironment } from "./environment";
import { type McpServerSpec, parseMcpConfig } from "./mcp/config";
import { loadPiMcp } from "./mcp/pi-mcp";
import type { McpRuntime } from "./mcp/runtime";
import { type FakeHttpServer, startFakeHttpMcp } from "./mcp/testing/fake-http-server";
import { ToolListCache } from "./mcp/tool-list-cache";
import { createRoleCatalog, loadRoleCatalog, resolveRoleCompaction } from "./roles/catalog";
import { assertRoleSkills } from "./skills/role-skills";
import { createSkillCatalog, type Skill } from "./skills/skills";
import { enqueueRoleTurn, roleTurnOptions } from "./testing";
import type { RunTokenIssuer } from "../run-token/run-token-issuer";

/**
 * O agente com papel no worker (ADR 0050, ADR 0051), no destino `agent` do handler do `chat-turn`: a roteadora escolhe o papel, o worker
 * monta o que ele usa (capabilities na ordem fixa, MCPs externos, skills, codemode, `ask_user`, app por MCP) e o laco e o `runAgent`
 * do worker, com o modelo roteirizado do pi. Os cenarios sao os do TDD (`docs/tdd/servico-do-agente.md`), sobre o `agents.db` de verdade.
 */
let host: TurnHost;
const fakes: FakeHttpServer[] = [];
beforeAll(async () => {
  host = await openTurnHost();
}, 60_000);
afterAll(() => host.close());
beforeEach(() => host.reset());
afterEach(async () => {
  for (const fake of fakes.splice(0)) await fake.close();
});

const USER = "u1";
/** Um emissor do auth de mentira: devolve sempre um token valido e nao recusa a pessoa. */
const fakeIssuer = (): RunTokenIssuer => ({
  lease: () => {
    const refused = new AbortController();
    return { token: async () => "token-da-execucao", refused: refused.signal, close: () => refused.abort() };
  },
});
/** O box do usuario em `url` (o diretorio no modo local), com os prazos de teste que vierem. */
const boxAt = (url: string, tuning: Record<string, unknown> = {}) => ({ directory: createUserBoxDirectory({ localUrl: url }), ...tuning });

type Seen = ReturnType<typeof systemSeenBy>;

const text = (value: string) => ({ content: [{ type: "text" as const, text: value }] });

const WORKSPACE_TOOLS = ["bash", "edit", "find", "grep", "ls", "read", "write"];
const unavailableOf = (updates: { type: string; payload: unknown }[]) =>
  updates.filter((update) => update.type === "capability.unavailable").map((update) => (update.payload as { name: string }).name);

interface RunOptions {
  /** As chaves da roteadora de mentira; sem elas ela responde `conversa` (organizador). */
  yes?: Record<string, number>;
  /** O turno de uma conversa (com `ask_user`) ou a execucao sem conversa. */
  conversation?: boolean;
  environment?: Partial<GeneralAgentEnvironment>;
  text?: string;
  /** O projeto da conversa: o `coder` so abre o workspace do box com ele. */
  projectId?: string;
}

/** Roda uma execucao de uma resposta so e devolve o que o modelo viu (prompt e tools) e o log da execucao. */
async function run(options: RunOptions = {}) {
  const model = await createFauxModel();
  let seen: Seen | undefined;
  model.faux.setResponses([
    ((context: Parameters<typeof systemSeenBy>[0]) => {
      seen = systemSeenBy(context);
      return model.ai.fauxAssistantMessage("pronto");
    }) as never,
  ]);
  const id = await enqueue(options);
  const finished = await host.runTurn(id, handler(model, options));
  return { id, run: finished, seen: seen as Seen, log: await host.log(id), model };
}

const enqueue = (options: RunOptions) =>
  enqueueRoleTurn(host.store, { userId: USER, text: options.text, conversation: options.conversation, projectId: options.projectId });
const handler = (model: Awaited<ReturnType<typeof createFauxModel>>, options: RunOptions) => roleTurnOptions(model, options);

/** Os servidores do catalogo, cada um a pedir uma chave que a pessoa nao salvou: o worker diz `not_connected`, sem rede. */
async function notConnectedRuntime(overrides: Record<string, unknown> = {}): Promise<McpRuntime> {
  const keyed = (name: string) => ({ url: `https://${name}.invalid/mcp`, vaultKey: name, headers: { authorization: "Bearer ${VAULT_KEY}" } });
  const names = ["exa", "firecrawl", "github", "ai-memory"];
  const servers = { ...Object.fromEntries(names.map((name) => [name, keyed(name)])), context7: { url: "http://127.0.0.1:1/mcp" } };
  const specs: Map<string, McpServerSpec> = parseMcpConfig({ mcpServers: { ...servers, ...overrides } }, (await loadPiMcp()).validateMcpServerConfig);
  return { specs, cache: new ToolListCache(), connectTimeoutMs: 1500 };
}

describe("o papel que a roteadora escolheu: o que o modelo recebe", () => {
  it("organizador: as instrucoes do papel abrem o prompt e so as tools dele (sem internet, sem sub-agente)", async () => {
    const { run: finished, seen, log } = await run();

    expect(finished.status).toBe("succeeded");
    expect(seen.text.startsWith(loadRoleCatalog().get("organizador").instructions)).toBe(true);
    expect(seen.tools).toContain("ask_user");
    for (const name of ["web_read", "run_sub_agent", "codemode"]) expect(seen.tools, name).not.toContain(name);
    // Sem o MCP do app configurado neste worker de teste, o papel segue sem as tools do app e o log fica sabendo.
    expect(log.filter((entry) => entry.type === "capability.unavailable").map((entry) => entry.payload)).toContainEqual({ name: "app", reason: "not_configured" });
    expect(log.some((entry) => entry.type === "role.applied")).toBe(false);
  });

  it("researcher: as tools do organizador, a internet e o sub-agente; as instrucoes do papel vem antes das das capabilities", async () => {
    const { seen, log } = await run({ yes: { web: 0.99 } });

    expect(seen.tools).toEqual(expect.arrayContaining(["ask_user", "codemode", "read_skill", "run_sub_agent", "web_read"]));
    const role = seen.text.indexOf(loadRoleCatalog().get("researcher").instructions);
    const web = seen.text.indexOf("You can reach the public web");
    const ask = seen.text.indexOf("Tool ask_user");
    expect(role).toBe(0);
    expect(web).toBeGreaterThan(role);
    // A ordem das capabilities e a do catalogo (ask-user antes de web-access), nao a de quem pediu.
    expect(ask).toBeGreaterThan(role);
    expect(ask).toBeLessThan(web);
    expect(log.filter((entry) => entry.type === "capability.unavailable").map((entry) => entry.payload)).toContainEqual({ name: "mcp", reason: "not_configured" });
  });

  it("coder roda como researcher (sem box configurado): role.applied diz por que, o prompt avisa que nao ha arquivos e nao ha tools de workspace", async () => {
    const { run: finished, seen, log } = await run({ yes: { code: 0.99 } });

    expect(finished.status).toBe("succeeded");
    expect(log.find((entry) => entry.type === "role.applied")?.payload).toEqual({ requested: "coder", applied: "researcher", reason: "no_workspace" });
    expect(seen.text.startsWith(loadRoleCatalog().get("researcher").instructions)).toBe(true);
    expect(seen.text).toContain("não tem acesso a arquivos nem a um shell");
    expect(seen.text).not.toContain("# Papel: coder");
    expect(seen.text).not.toContain("Workspace tools");
    expect(seen.tools).toEqual(expect.arrayContaining(["run_sub_agent", "web_read"]));
    for (const name of WORKSPACE_TOOLS) expect(seen.tools, name).not.toContain(name);
    // O navegador e do box: sem box nao ha tool `browser_*` nem de um servidor `playwright` no worker.
    expect(seen.tools.filter((name) => name.startsWith("browser_") || name.includes("playwright"))).toEqual([]);
  });

  it("coder com o box configurado mas sem o box no ar roda como researcher e o motivo e box_unavailable", async () => {
    // Um servidor que abriu e fechou: a porta existe e ninguem atende.
    const gone = await startFakeHttpMcp([]);
    const url = new URL(gone.url).origin;
    await gone.close();

    const { run: finished, seen, log } = await run({
      yes: { code: 0.99 },
      projectId: "proj-a",
      environment: { box: boxAt(url, { connectTimeoutMs: 1000 }), runTokenIssuer: fakeIssuer() },
    });

    expect(finished.status).toBe("succeeded");
    expect(log.find((entry) => entry.type === "role.applied")?.payload).toEqual({ requested: "coder", applied: "researcher", reason: "box_unavailable" });
    expect(seen.text).toContain("não tem acesso a arquivos nem a um shell");
    for (const name of WORKSPACE_TOOLS) expect(seen.tools, name).not.toContain(name);
    expect(seen.tools.filter((name) => name.startsWith("browser_") || name.includes("playwright"))).toEqual([]);
  });

  it("coder com o box e o segredo mas numa execucao sem projeto roda como researcher (no_workspace): nao ha workspace a abrir", async () => {
    const box = await startFakeHttpMcp([]);
    fakes.push(box);

    const { log } = await run({ yes: { code: 0.99 }, environment: { box: boxAt(new URL(box.url).origin), runTokenIssuer: fakeIssuer() } });

    expect(log.find((entry) => entry.type === "role.applied")?.payload).toEqual({ requested: "coder", applied: "researcher", reason: "no_workspace" });
    expect(box.headers).toEqual([]);
  });

  it("coder de um usuario sem box (o diretorio nao acha nenhum) roda como researcher (no_workspace)", async () => {
    const box = await startFakeHttpMcp([]);
    fakes.push(box);

    const { log } = await run({ yes: { code: 0.99 }, projectId: "proj-a", environment: { box: { directory: { resolve: () => undefined } } } });

    expect(log.find((entry) => entry.type === "role.applied")?.payload).toEqual({ requested: "coder", applied: "researcher", reason: "no_workspace" });
    expect(box.headers).toEqual([]);
  });

  it("o organizador e o researcher nunca falam com o box, mesmo configurado", async () => {
    const box = await startFakeHttpMcp([]);
    fakes.push(box);
    const environment = { box: boxAt(new URL(box.url).origin), runTokenIssuer: fakeIssuer() };

    await run({ projectId: "proj-a", environment });
    await run({ projectId: "proj-a", environment, yes: { web: 0.99 } });

    expect(box.headers).toEqual([]);
  });

  it("as tools do box chegam ao modelo como as do `tools/list` dele, e uma imagem do box passa ao modelo como imagem", async () => {
    const png = "iVBORw0KGgo=";
    const box = await startFakeHttpMcp([
      { name: "read", description: "Read a file", call: () => ({ content: [{ type: "text", text: "Read image file" }, { type: "image", data: png, mimeType: "image/png" }] }) },
      { name: "bash", description: "Run a command", call: () => ({ content: [{ type: "text", text: "falhou" }], isError: true }) },
    ]);
    fakes.push(box);
    const model = await createFauxModel();
    let seen: Seen | undefined;
    let results: { isError?: boolean; content: { type: string; text?: string; data?: string }[] }[] = [];
    model.faux.setResponses([
      ((context: Parameters<typeof systemSeenBy>[0]) => {
        seen = systemSeenBy(context);
        return model.ai.fauxAssistantMessage(
          [model.ai.fauxToolCall("read", { path: "print.png" }, { id: "r-1" }), model.ai.fauxToolCall("bash", { command: "false" }, { id: "r-2" })],
          { stopReason: "toolUse" },
        );
      }) as never,
      ((context: { messages: { role: string; isError?: boolean; content: { type: string; text?: string; data?: string }[] }[] }) => {
        results = context.messages.filter((message) => message.role === "toolResult");
        return model.ai.fauxAssistantMessage("pronto");
      }) as never,
    ]);
    const id = await enqueue({ projectId: "proj-a" });

    const finished = await host.runTurn(id, handler(model, { yes: { code: 0.99 }, environment: { box: boxAt(new URL(box.url).origin), runTokenIssuer: fakeIssuer() } }));

    expect(finished.status).toBe("succeeded");
    expect(seen?.tools).toEqual(expect.arrayContaining(["read", "bash", "codemode"]));
    expect(results[0]?.content).toContainEqual({ type: "image", data: png, mimeType: "image/png" });
    // O box responde `isError`: o modelo recebe um erro de ferramenta com o texto dele.
    expect(results[1]).toMatchObject({ isError: true });
    expect(results[1]?.content.map((block) => block.text).join("")).toContain("falhou");
    // Cada chamada leva o token do coder do projeto e a chave `<runId>:<toolCallId>`; a abertura nao leva chave.
    const keys = box.headers.map((headers) => headers["idempotency-key"]).filter(Boolean);
    expect([...new Set(keys)]).toEqual([`${id}:r-1`, `${id}:r-2`]);
  });

  it("a ferramenta da tela que espera a pessoa (#438): o log diz que esperou e que voltou, e a chamada entrega o resultado", async () => {
    let held = true;
    let release = () => undefined as void;
    const clicked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const box = await startFakeHttpMcp([{ name: "browser_click", call: () => clicked.then(() => text("clicado")) }], { screenWaiting: () => held });
    fakes.push(box);
    const model = await createFauxModel();
    let results: { content: { text?: string }[] }[] = [];
    model.faux.setResponses([
      model.ai.fauxAssistantMessage([model.ai.fauxToolCall("browser_click", {}, { id: "c-1" })], { stopReason: "toolUse" }),
      ((context: { messages: { role: string; content: { text?: string }[] }[] }) => {
        results = context.messages.filter((message) => message.role === "toolResult");
        return model.ai.fauxAssistantMessage("pronto");
      }) as never,
    ]);
    const id = await enqueue({ projectId: "proj-a" });
    const states = async () => (await host.log(id)).filter((entry) => entry.type === "screen.wait").map((entry) => (entry.payload as { state: string }).state);
    const environment = { box: boxAt(new URL(box.url).origin, { screenPollMs: 20 }), runTokenIssuer: fakeIssuer() };

    const running = host.runTurn(id, handler(model, { yes: { code: 0.99 }, environment }));
    await vi.waitFor(async () => expect(await states()).toEqual(["waiting"]), { timeout: 15_000 });
    held = false;
    release();

    expect((await running).status).toBe("succeeded");
    expect(await states()).toEqual(["waiting", "resumed"]);
    expect(results[0]?.content.map((block) => block.text).join("")).toContain("clicado");
  });

  it("as capabilities do turno (agendar, ferramentas da conversa) entram depois das do papel", async () => {
    const { seen } = await run();

    expect(seen.tools).toEqual(expect.arrayContaining(["set_conversation_project", "send_conversation_to_review"]));
  });
});

/** 400 caracteres = 100 tokens: cada troca abaixo (pergunta e resposta de 200 caracteres) custa 100 tokens. */
const cheap = (label: string) => `${label} `.padEnd(200, ".");

describe("a conversa longa", () => {
  it("chega ao papel como o resumo mais as trocas dentro do orcamento, e o /compact vale tambem", async () => {
    const model = await createFauxModel();
    const options = { ...roleTurnOptions(model), history: { historyBudgetTokens: 250, summaryTriggerTokens: 250 } };
    const { conversation } = await host.store.conversations.create({ userId: USER, title: "Longa" });
    const ask = (text: string) =>
      host.store.enqueueTurn(conversation.id, { userId: USER, turnId: `t-${Math.random()}`, payload: { text, route: "steps" } }).then(({ run }) => run.id);
    for (let index = 1; index <= 5; index += 1) {
      model.faux.setResponses([model.ai.fauxAssistantMessage(cheap(`resposta ${index}`))]);
      await host.runTurn(await ask(cheap(`pergunta ${index}`)), options);
    }
    // No 6o turno as trocas 1 a 3 passam do gatilho: o worker as resume, com o mesmo modelo, antes de o papel rodar.
    let user = "";
    model.faux.setResponses([
      model.ai.fauxAssistantMessage("RESUMO DO WORKER"),
      ((context: { messages: { role: string; content: unknown }[] }) => {
        user = JSON.stringify(context.messages.find((message) => message.role === "user")?.content);
        return model.ai.fauxAssistantMessage("ok");
      }) as never,
    ]);

    const run = await host.runTurn(await ask("e agora?"), options);

    expect(run.status).toBe("succeeded");
    expect(user).toContain("RESUMO DO WORKER");
    expect(user).toContain("pergunta 5");
    expect(user).not.toContain("pergunta 1");
    expect(user).toContain("e agora?");

    model.faux.setResponses([model.ai.fauxAssistantMessage("RESUMO MANUAL")]);
    const compact = await host.runTurn(await ask("/compact foque em X"), options);

    expect(compact.result).toMatchObject({ text: expect.stringMatching(/^Conversa compactada: de ~\d+ para ~\d+ tokens\.$/) });
    expect((await host.store.conversations.get(conversation.id, USER))?.meta.summary).toMatchObject({ text: "RESUMO MANUAL" });
  });
});

describe("o ask_user do papel", () => {
  it("o turno de uma conversa recebe a pergunta e a execucao sem conversa nao: o papel respeita o que o worker sabe", async () => {
    const withConversation = await run();
    const without = await run({ conversation: false });

    expect(withConversation.seen.tools).toContain("ask_user");
    expect(without.seen.tools).not.toContain("ask_user");
    expect(without.seen.text).not.toContain("Tool ask_user");
  });

  it("sem conversa o papel com internet segue com o resto das tools", async () => {
    const { seen } = await run({ conversation: false, yes: { web: 0.99 } });

    expect(seen.tools).not.toContain("ask_user");
    expect(seen.tools).toEqual(expect.arrayContaining(["web_read", "run_sub_agent", "codemode", "read_skill"]));
  });

  it("o ask_user deixa a execucao Aguardando resposta, com a pergunta como resposta", async () => {
    const model = await createFauxModel();
    model.faux.setResponses([model.ai.fauxAssistantMessage([model.ai.fauxToolCall("ask_user", { question: "Em qual projeto?" }, { id: "ask-1" })], { stopReason: "toolUse" })]);
    const id = await enqueue({});

    const finished = await host.runTurn(id, handler(model, {}));

    expect(finished).toMatchObject({ status: "awaiting_user", finishedAt: null, error: null, result: { text: "Em qual projeto?" } });
    expect(finished.meta).toMatchObject({ askUser: { question: "Em qual projeto?", toolCallId: "ask-1" } });
    expect(model.faux.state.callCount).toBe(1);
  });
});

describe("o app do papel (ADR 0053)", () => {
  it("com o MCP do app e o emissor do auth, as tools do app entram sem prefixo, depois das instrucoes do papel", async () => {
    const app = await startFakeHttpMcp([{ name: "create_task", description: "Create a task", call: () => text("ok") }]);
    fakes.push(app);

    const { seen, log } = await run({ environment: { authMcpUrl: app.url, runTokenIssuer: fakeIssuer() } });

    expect(seen.tools).toContain("create_task");
    expect(seen.text.indexOf("You work on the user's own timeline")).toBeGreaterThan(seen.text.indexOf("# Papel: organizador"));
    expect(unavailableOf(log)).not.toContain("app");
    // O token e assinado por execucao: o MCP do app o recebe como credencial.
    expect(app.headers.some((headers) => typeof headers.authorization === "string" && headers.authorization.startsWith("Bearer "))).toBe(true);
  });

  it.each([
    ["o papel que roda como pedido", {}, "organizador"],
    ["o coder que roda como researcher (sem box)", { code: 0.99 }, "researcher"],
  ])("o token do app leva o papel aplicado: %s (ADR 0087)", async (_, yes, applied) => {
    const app = await startFakeHttpMcp([{ name: "create_task", call: () => text("ok") }]);
    fakes.push(app);
    const asked: string[] = [];
    const issuer: RunTokenIssuer = {
      lease: (request) => {
        asked.push(`${request.destination}:${request.role}`);
        return fakeIssuer().lease(request);
      },
    };

    await run({ yes: yes as Record<string, number>, environment: { authMcpUrl: app.url, runTokenIssuer: issuer } });

    expect(asked).toEqual([`app-mcp:${applied}`]);
  });

  it("sem o emissor do auth, o papel segue sem as tools do app e diz not_configured", async () => {
    const app = await startFakeHttpMcp([{ name: "create_task", call: () => text("ok") }]);
    fakes.push(app);

    const { run: finished, seen, log } = await run({ environment: { authMcpUrl: app.url } });

    expect(finished.status).toBe("succeeded");
    expect(seen.tools).not.toContain("create_task");
    expect(log.filter((entry) => entry.type === "capability.unavailable").map((entry) => entry.payload)).toContainEqual({ name: "app", reason: "not_configured" });
    expect(app.headers).toEqual([]);
  });
});

describe("os servidores MCP do papel", () => {
  it("cada papel conecta so os servidores dele (o catalogo de papeis diz quais)", async () => {
    const environment = { mcp: await notConnectedRuntime() };

    const organizador = await run({ environment });
    const researcher = await run({ environment, yes: { web: 0.99 } });

    expect(unavailableOf(organizador.log).filter((name) => name.startsWith("mcp:"))).toEqual([]);
    expect(unavailableOf(researcher.log).filter((name) => name.startsWith("mcp:")).sort()).toEqual(["mcp:context7", "mcp:exa", "mcp:firecrawl"]);
    expect(researcher.log.filter((entry) => entry.type === "capability.unavailable").map((entry) => entry.payload)).toContainEqual({ name: "mcp:exa", reason: "not_connected" });
  });

  it("o `braid` nunca entra pela capability mcp, mesmo estando no arquivo", async () => {
    const environment = { mcp: await notConnectedRuntime({ braid: { url: "${BRAID_URL}", prefixTools: false } }) };

    const { log } = await run({ environment, yes: { web: 0.99 } });

    expect(unavailableOf(log)).not.toContain("mcp:braid");
  });

  it("o `serversFor` do ambiente, quando existe, vale mais que o catalogo", async () => {
    const environment = { mcp: { ...(await notConnectedRuntime()), serversFor: () => ["github"] } };

    const { log } = await run({ environment, yes: { web: 0.99 } });

    expect(unavailableOf(log).filter((name) => name.startsWith("mcp:"))).toEqual(["mcp:github"]);
  });

  it("um servidor que responde conta mcp.connected e so as tools permitidas do papel chegam ao modelo", async () => {
    const memory = await startFakeHttpMcp([
      { name: "memory_query", call: () => text("achei") },
      { name: "memory_read_page", call: () => text("pagina") },
      { name: "memory_write_page", call: () => text("gravou") },
      { name: "memory_delete_page", call: () => text("apagou") },
    ]);
    fakes.push(memory);
    const real = loadRoleCatalog();
    const roles = createRoleCatalog({
      organizador: real.get("organizador"),
      researcher: { ...real.get("researcher"), mcpServers: ["ai-memory"], mcpAllowTools: { "ai-memory": ["memory_query", "memory_read_page"] } },
      coder: real.get("coder"),
    });
    const environment = { roles, mcp: await notConnectedRuntime({ "ai-memory": { url: memory.url } }) };

    const { seen, log } = await run({ environment, yes: { web: 0.99 } });

    expect(seen.tools).toEqual(expect.arrayContaining(["mcp__ai_memory__memory_query", "mcp__ai_memory__memory_read_page"]));
    expect(seen.tools.filter((name) => name.startsWith("mcp__ai_memory__") && /write|delete/.test(name))).toEqual([]);
    expect(log.filter((entry) => entry.type === "mcp.connected").map((entry) => entry.payload)).toContainEqual({ server: "ai-memory", tools: 2 });
  });
});

describe("os limites do papel", () => {
  it("o limite de turnos do papel falha a execucao sem nova tentativa, dizendo o limite", async () => {
    const real = loadRoleCatalog();
    const roles = createRoleCatalog({ organizador: real.get("organizador"), researcher: { ...real.get("researcher"), maxTurns: 1 }, coder: real.get("coder") });
    const model = await createFauxModel();
    model.faux.setResponses([
      model.ai.fauxAssistantMessage([model.ai.fauxToolCall("read_skill", { name: "web-research" }, { id: "call-1" })], { stopReason: "toolUse" }),
      model.ai.fauxAssistantMessage("nunca chega"),
    ]);
    const id = await enqueue({});

    const finished = await host.runTurn(id, { ...handler(model, {}), generalAgent: { ...defaultGeneralAgentEnvironment(), roles }, resolveDestination: () => "agent" });

    expect(finished.status).toBe("failed");
    expect(finished.error).toBe("The run reached the limit of 1 turns");
    expect((await host.store.jobs.forRun(id))?.attempts).toBe(1);
  });

  it("a compactacao do papel vale, e a do ambiente (testes) vale mais que ela", () => {
    const coder = loadRoleCatalog().get("coder");
    expect(resolveRoleCompaction(coder, undefined)).toEqual(coder.compaction);
    expect(resolveRoleCompaction(coder, { thresholdPercent: 0.5 })).toEqual({ ...coder.compaction, thresholdPercent: 0.5 });
  });
});

describe("as skills do papel", () => {
  it("researcher: a lista de skills e a ultima coisa do prompt, depois das instrucoes das capabilities, e read_skill e uma tool a mais", async () => {
    const { seen } = await run({ yes: { web: 0.99 } });

    const role = seen.text.indexOf(loadRoleCatalog().get("researcher").instructions);
    const ask = seen.text.indexOf("Tool ask_user");
    const web = seen.text.indexOf("You can reach the public web");
    const skills = seen.text.indexOf("<available_skills>");
    expect(role).toBe(0);
    expect(skills).toBeGreaterThan(Math.max(ask, web));
    expect(seen.text).toContain("<name>web-research</name>");
    expect(seen.tools).toContain("read_skill");
  });

  it("organizador: so as skills que servem sem internet nem codigo", async () => {
    const { seen } = await run();

    expect([...seen.text.matchAll(/<name>(.*?)<\/name>/g)].map((match) => match[1])).toEqual(["grilling", "to-questionnaire"]);
  });

  it("o modelo chama read_skill e recebe o corpo da skill; uma skill de fora do papel volta como erro que diz quais existem", async () => {
    const model = await createFauxModel();
    let results: string[] = [];
    model.faux.setResponses([
      model.ai.fauxAssistantMessage(
        [model.ai.fauxToolCall("read_skill", { name: "web-research" }, { id: "s-1" }), model.ai.fauxToolCall("read_skill", { name: "obscura" }, { id: "s-2" })],
        { stopReason: "toolUse" },
      ),
      ((context: { messages: { role: string; content: unknown; isError?: boolean }[] }) => {
        results = context.messages.filter((message) => message.role === "toolResult").map((message) => `${message.isError ? "ERRO " : ""}${JSON.stringify(message.content)}`);
        return model.ai.fauxAssistantMessage("pronto");
      }) as never,
    ]);
    const id = await enqueue({});

    const finished = await host.runTurn(id, { ...handler(model, { yes: { web: 0.99 } }) });

    expect(finished.status).toBe("succeeded");
    expect(results).toHaveLength(2);
    expect(results[0]).toContain("Pesquisa na web com integridade");
    expect(results[1]).toMatch(/^ERRO .*Skill \\"obscura\\" is not available to this agent. Available skills: web-research/);
  });

  it("um papel que lista uma skill com scripts/ sem exigir o workspace derruba a partida", async () => {
    const pesada: Skill = { name: "pesada", description: "Com codigo.", hasScripts: true, onlyWhenAsked: false, read: async () => "" };
    const real = loadRoleCatalog();
    const roles = createRoleCatalog({ organizador: { ...real.get("organizador"), skills: [] }, researcher: { ...real.get("researcher"), skills: ["pesada"] }, coder: real.get("coder") });

    expect(() => assertRoleSkills(roles, createSkillCatalog([pesada]))).toThrow(/scripts\/ folder/);
  });
});

describe("o codemode do papel", () => {
  it("researcher: a tool codemode entra, com as instrucoes depois das das capabilities e antes da lista de skills; o organizador nao a tem", async () => {
    const researcher = await run({ yes: { web: 0.99 } });
    const organizador = await run();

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

  it("coder (sem box, como researcher) tem a tool codemode", async () => {
    const { seen } = await run({ yes: { code: 0.99 } });

    expect(seen.tools).toContain("codemode");
  });

  /** Roda `code` no codemode do researcher e devolve o texto do resultado da tool que o modelo viu. */
  async function script(code: string, environment: Partial<GeneralAgentEnvironment> = {}) {
    const model = await createFauxModel();
    let result = "";
    model.faux.setResponses([
      model.ai.fauxAssistantMessage([model.ai.fauxToolCall("codemode", { code }, { id: "call-1" })], { stopReason: "toolUse" }),
      ((context: { messages: { role: string; content: { type: string; text?: string }[] }[] }) => {
        result = context.messages
          .filter((message) => message.role === "toolResult")
          .map((message) => message.content.map((block) => block.text ?? "").join("\n"))
          .join("\n");
        return model.ai.fauxAssistantMessage("pronto");
      }) as never,
    ]);
    const id = await enqueue({});
    await host.runTurn(id, handler(model, { yes: { web: 0.99 }, environment }));
    return { result, id };
  }

  it("sem o box, `$keep` diz o que falta", async () => {
    const { result } = await script('try { await $keep("x", "y"); } catch (error) { text(error.message); }');

    expect(result).toContain("$keep needs the workspace capability");
  });

  it("o script le o app como as outras tools, com a chave `runId:toolCallId:n`, e a escrita no dominio volta recusada", async () => {
    const app = await startFakeHttpMcp([
      { name: "list_tasks", annotations: { readOnlyHint: true }, call: () => text('[{"name":"Pintar"}]') },
      { name: "create_task", call: () => text("created") },
    ]);
    fakes.push(app);

    const { result, id } = await script(
      'const tasks = JSON.parse(await tools.list_tasks({}));\ntry { await tools.create_task({}); } catch (error) { text(error.message); }\nreturn tasks.length;',
      { authMcpUrl: app.url, runTokenIssuer: fakeIssuer() },
    );

    expect(result).toContain("create_task writes to the app's domain");
    expect(result).toContain("- #1 list_tasks {} ok");
    expect(result).toContain("- #2 create_task {} blocked");
    // Cada chamada MCP abre varias requisicoes HTTP com a mesma chave; so a leitura levou chave, a escrita nunca saiu do worker.
    expect([...new Set(app.headers.map((headers) => headers["idempotency-key"]).filter(Boolean))]).toEqual([`${id}:call-1:1`]);
  });
});
