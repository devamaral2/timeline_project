import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentCapability } from "@repo/agents";
import { createFauxModel } from "@repo/agents/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ASK_USER_CAPABILITY, ASK_USER_TOOL } from "../../apps/worker/src/agents/chat-turn/ask-user/ask-user";
import { createAppCapability, APP_CAPABILITY } from "../../apps/worker/src/agents/general-agent/capabilities/app";
import { createCapabilityCatalog } from "../../apps/worker/src/agents/general-agent/capabilities/catalog";
import { CODEMODE_CAPABILITY, createCodemodeCapability } from "../../apps/worker/src/agents/general-agent/codemode/capability";
import { MCP_CONFIG_FILE } from "../../apps/worker/src/agents/general-agent/environment";
import { readMcpConfigFile } from "../../apps/worker/src/agents/general-agent/mcp/config";
import { loadPiMcp } from "../../apps/worker/src/agents/general-agent/mcp/pi-mcp";
import { loadRoleCatalog, ROLE_NAMES } from "../../apps/worker/src/agents/general-agent/roles/catalog";
import { createSkillsCapability } from "../../apps/worker/src/agents/general-agent/skills/capability";
import { createHelper } from "../../apps/worker/src/agents/model-choice/helper";
import { fixedModels } from "../../apps/worker/src/agents/model-choice/testing";
import type { RunKeys } from "../../apps/worker/src/agents/run-keys/run-keys";
import { loadSkillCatalog, type Skill } from "../../apps/worker/src/agents/general-agent/skills/skills";
// O workspace do coder fica no box (apps/agent-box): as sete tools dele entram na conta de nomes do papel (o worker as chama pelo MCP do box).
import { createWorkspaceTools } from "../../apps/agent-box/src/workspace/workspace-tools";

const WORKSPACE_CAPABILITY = "workspace";
import { AGENT_FEATURES, type AgentFeatureCover, featuresOf } from "@repo/contracts";
import { DESKTOP_TOOLS } from "../../apps/agent-box/src/desktop/desktop-tools";
import { createCustomArtifactCapability } from "../../apps/worker/src/agents/custom-artifact-capability/custom-artifact-capability";
import { createConversationActionsCapability } from "../../apps/worker/src/agents/chat-turn/conversation-actions/conversation-actions";
import { readConfig } from "../../apps/mcp/src/config";
import { createMcpHttpServer } from "../../apps/mcp/src/server";
import { runTokenForTest, startMcpBadgeProxy, testAuthKeys } from "../../apps/mcp/src/testing/badges";

/**
 * O invariante dos papeis (TDD item 3.1): nenhum nome de tool se repete entre todas as capabilities e MCPs de um papel, porque o
 * `assembleAgent` lanca erro com tool duplicada. As tools sem prefixo sao as das capabilities do servico e as do app (as do
 * `apps/mcp` de verdade, listadas por ele); as dos MCPs externos tem sempre o prefixo `mcp__<servidor>__`, entao so podem colidir
 * entre si, e o que decide isso e o prefixo de cada servidor.
 */
const KEY = `bak_${"a".repeat(43)}`;
let mcp: Server;
let proxy: Awaited<ReturnType<typeof startMcpBadgeProxy>>;
let appToolNames: string[];
let appWriteTools: ReadonlySet<string>;

beforeAll(async () => {
  // A API nao e chamada: so a lista de tools do MCP.
  mcp = createMcpHttpServer(readConfig({ AUTH_SERVICE_URL: "http://127.0.0.1:9" }), undefined, { keys: testAuthKeys });
  await new Promise<void>((resolveListen) => mcp.listen(0, "127.0.0.1", resolveListen));
  // So o auth chega ao MCP: o de mentira carimba o cracha do pedido do cliente do worker.
  proxy = await startMcpBadgeProxy(`http://127.0.0.1:${(mcp.address() as AddressInfo).port}`);
  const app = await createAppCapability({ url: `${proxy.url}/mcp`, token: KEY, runId: "run-1" });
  // As de apagar so aparecem a uma execucao que as pede (ADR 0102): o token e so para o cracha e o MCP lerem quem e.
  const deleting = await createAppCapability({ url: `${proxy.url}/mcp`, token: runTokenForTest(), runId: "run-1", mayDelete: true });
  appToolNames = [...new Set([...(app.tools ?? []), ...(deleting.tools ?? [])].map((tool) => tool.name))];
  appWriteTools = deleting.writeTools ?? new Set();
});
afterAll(async () => {
  await proxy.close();
  await new Promise((done) => mcp.close(done));
});

const duplicates = (names: readonly string[]) => names.filter((name, index) => names.indexOf(name) !== index);

describe("o invariante de nomes de tool de cada papel", () => {
  const catalog = loadRoleCatalog();

  it("o servico lista as tools do app (sem isso o teste nao prova nada)", () => {
    expect(appToolNames).toEqual(expect.arrayContaining(["create_task", "list_artifacts"]));
  });

  it.each(ROLE_NAMES)("%s: nenhum nome se repete entre as tools do app e as das capabilities do papel", async (name) => {
    const faux = await createFauxModel();
    const role = catalog.get(name);
    // O `ask_user` e do turno (so o nome da tool conta aqui); as outras sao as do catalogo do worker.
    const askUser = { name: ASK_USER_CAPABILITY, tools: [{ name: ASK_USER_TOOL }] } as unknown as AgentCapability;
    const service = [...createCapabilityCatalog({ model: faux.model, streamFn: faux.streamFn }, (capability) => capability, createHelper({ models: fixedModels({}), userId: "u1", keys: {} as RunKeys })), askUser].filter((capability) => role.capabilities.includes(capability.name));
    // As skills do papel entram como capability a mais, por ultimo (a lista delas fica no fim do prompt).
    const skills = role.skills.length > 0 ? [createSkillsCapability({ skills: role.skills.map((skill) => loadSkillCatalog().get(skill) as Skill) })] : [];
    // O workspace (so o coder) tem as sete tools de arquivo e shell: tambem entram na conta.
    const workspaceRoot = await mkdtemp(join(tmpdir(), "roles-workspace-"));
    const workspace: AgentCapability[] = role.capabilities.includes(WORKSPACE_CAPABILITY)
      ? [{ name: WORKSPACE_CAPABILITY, tools: (await createWorkspaceTools({ root: workspaceRoot })).tools.map(({ name }) => ({ name })) } as unknown as AgentCapability]
      : [];
    // O codemode se monta sobre as outras e acrescenta a tool `codemode`: o nome dela tambem nao pode colidir.
    const codemode = role.capabilities.includes(CODEMODE_CAPABILITY) ? [await createCodemodeCapability({ capabilities: service })] : [];
    const names = [
      ...[...service, ...skills, ...workspace, ...codemode].flatMap((capability) => (capability.tools ?? []).map((tool) => tool.name)),
      ...(role.capabilities.includes(APP_CAPABILITY) ? appToolNames : []),
    ];

    await rm(workspaceRoot, { recursive: true, force: true });
    expect(names.length).toBeGreaterThan(0);
    expect(names.includes("bash"), name).toBe(name === "coder");
    expect(duplicates(names), name).toEqual([]);
    expect(names.includes("read_skill"), name).toBe(role.skills.length > 0);
    // As tools do servico e do app nunca tomam o prefixo dos MCPs externos.
    expect(names.filter((tool) => tool.startsWith("mcp__")), name).toEqual([]);
  });

  it.each(ROLE_NAMES)("%s: os servidores MCP do papel tem prefixos diferentes entre si, e o prefixo nunca e o das tools do servico", async (name) => {
    const pi = await loadPiMcp();
    const specs = readMcpConfigFile(MCP_CONFIG_FILE, pi.validateMcpServerConfig);
    const prefixes = catalog.get(name).mcpServers.map((server) => {
      expect(specs.get(server)?.prefixTools, `${name}: ${server}`).toBe(true);
      return pi.createMcpToolName(server, "x", () => false).slice(0, -1);
    });

    expect(duplicates(prefixes), name).toEqual([]);
    for (const prefix of prefixes) expect(prefix).toMatch(/^mcp__/);
  });

  it("o codemode recusa as escritas do app de verdade: toda tool que nao e so de leitura no `apps/mcp` conta como escrita", () => {
    // A lista vem do `apps/mcp` de verdade: uma tool de escrita nova sem `readOnlyHint` e recusada por padrao, nao liberada.
    expect([...appWriteTools]).toEqual(expect.arrayContaining(["create_task", "update_task", "create_artifact", "apply_changes"]));
    expect([...appWriteTools]).not.toEqual(expect.arrayContaining(["list_artifacts"]));
    expect(appToolNames.filter((name) => !appWriteTools.has(name))).toEqual(expect.arrayContaining(["list_artifacts", "list_tracked_tasks", "get_task"]));
    for (const name of appToolNames.filter((tool) => /^(create|update|delete|apply|set|send)_/.test(tool))) expect(appWriteTools.has(name), name).toBe(true);
  });

  it("o detector pega o nome repetido (o teste nao passa por nao olhar)", () => {
    expect(duplicates(["web_read", "create_task", "web_read"])).toEqual(["web_read"]);
  });
});

/**
 * Os recursos que a pessoa liga e desliga por agente (ADR 0096): quem ajustou um agente so tem o que um recurso cobre. Uma ferramenta,
 * um servidor ou uma skill nova sem recurso sumiria desses agentes sem ninguem poder ligar; um recurso sem nada atras seria uma chave
 * que nao faz nada.
 */
describe("todo o que um agente alcanca tem um recurso na ficha", () => {
  const catalog = loadRoleCatalog();
  const covers: AgentFeatureCover[] = AGENT_FEATURES.map((feature) => feature.covers);
  const named = new Set(covers.flatMap((cover) => cover.tools ?? []));
  const covered = (tool: string) => named.has(tool) || covers.some((cover) => cover.toolPrefix && tool.startsWith(cover.toolPrefix));

  /** Todas as ferramentas que o modelo pode receber, menos as dos MCPs externos e a `read_skill`, que somem com o que as traz. */
  const reachable = async () => {
    const faux = await createFauxModel();
    const role = createCapabilityCatalog({ model: faux.model, streamFn: faux.streamFn }, (capability) => capability, createHelper({ models: fixedModels({}), userId: "u1", keys: {} as RunKeys }));
    const conversation = createConversationActionsCapability({ store: {} as never, projects: {} as never, run: { id: "r", userId: "u1", conversationId: "c" } });
    const root = await mkdtemp(join(tmpdir(), "features-workspace-"));
    const workspace = (await createWorkspaceTools({ root })).tools.map((tool) => tool.name);
    await rm(root, { recursive: true, force: true });
    const ownTypes = createCustomArtifactCapability({ userId: "u1", runId: "r", workspace: { custom: {} } } as never);
    return [...role, ...(conversation ? [conversation] : []), ...(ownTypes ? [ownTypes] : [])]
      .flatMap((capability) => (capability.tools ?? []).map((tool) => tool.name))
      .concat(appToolNames, workspace, [...DESKTOP_TOOLS], ASK_USER_TOOL, "codemode", "browser_navigate");
  };

  it("cada ferramenta do app, do turno, da internet e do computador", async () => {
    expect((await reachable()).filter((tool) => !covered(tool))).toEqual([]);
  });

  it("e cada nome citado por um recurso existe", async () => {
    const real = new Set(await reachable());
    // So existe com uma busca configurada no `web-access`, que o worker nao tem.
    expect([...named].filter((tool) => !real.has(tool))).toEqual(["web_search"]);
  });

  it("os servidores MCP e as skills de cada papel sao os que o acesso oferece na ficha", () => {
    for (const name of ROLE_NAMES) {
      const offered = AGENT_FEATURES.filter((feature) => featuresOf(name).includes(feature.id)).map((feature): AgentFeatureCover => feature.covers);
      expect(offered.flatMap((cover) => cover.mcpServer ?? []).sort(), name).toEqual([...catalog.get(name).mcpServers].sort());
      expect(offered.flatMap((cover) => cover.skill ?? []).sort(), name).toEqual([...catalog.get(name).skills].sort());
    }
  });
});
