import { describe, expect, it } from "vitest";
import { type AgentFeatureId, featuresOf } from "./agent-features";
import {
  agentCommands, APP_CHAT_COMMAND_IDS, APP_CHAT_COMMANDS, isReachable, personChatCommands, readAgentCommand, runsOnLocalClaude,
} from "./chat-commands";
import type { AgentRole } from "./agent-runs/updates";
import type { InstalledSkillDto } from "./agent-skills";
import type { PersonAgentDto, PersonAgentIcon } from "./person-agents";
import { personChatCommandsSchema } from "./schemas";

const agent = (id: string, icon: PersonAgentIcon, access: AgentRole | null, overrides: Partial<PersonAgentDto> = {}): PersonAgentDto => ({
  id, icon, access, kind: access ? "receiver" : "helper", origin: null, name: id, when: "x", how: "", features: null, programs: null, skills: [], model: null, ...overrides,
});
const PROGRAMMER = agent("Programador", "code", "coder");
const RESEARCHER = agent("Pesquisador", "search", "researcher");
const REVIEWER = agent("Revisor", "glasses", "organizador");
const HELPER = agent("Subagente", "bot", null);
const TEAM = [PROGRAMMER, RESEARCHER, REVIEWER, HELPER];

const skill = (name: string, overrides: Partial<InstalledSkillDto> = {}): InstalledSkillDto => ({
  id: `id-${name}`, name, description: `Use para ${name}.`, source: "dono/skills", url: "https://github.com/dono/skills", onlyWhenAsked: false, needsComputer: false, ...overrides,
});
const without = (access: AgentRole, ...off: AgentFeatureId[]) => featuresOf(access).filter((id) => !off.includes(id));
const ALL_KEYS = new Set(["composio", "exa", "firecrawl", "github", "ai-memory"]);

const find = (name: string, agents = TEAM, skills: InstalledSkillDto[] = []) => agentCommands(agents, skills).find((command) => command.name === name);
const owners = (name: string, agents = TEAM, skills: InstalledSkillDto[] = []) => find(name, agents, skills)?.agents.map(({ name: owner }) => owner);
const listed = (keys: ReadonlySet<string> = ALL_KEYS, agents = TEAM, skills: InstalledSkillDto[] = []) => personChatCommands(agents, skills, keys).map(({ name }) => name);

describe("os comandos do app", () => {
  it("cada um tem o seu id, e nenhum nome leva a dois", () => {
    const names = APP_CHAT_COMMANDS.flatMap(({ slug, aliases }) => [slug, ...aliases]);

    expect(APP_CHAT_COMMANDS.map(({ id }) => id)).toEqual([...APP_CHAT_COMMAND_IDS]);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toEqual(expect.arrayContaining(["model", "providers", "projects", "app_theme", "connections"]));
  });
});

describe("quem atende um comando", () => {
  it("a skill de codigo e so de quem tem codigo; a que todo acesso oferece e de todos, na ordem da pessoa", () => {
    expect(owners("tdd")).toEqual(["Programador"]);
    expect(owners("github")).toEqual(["Programador"]);
    expect(owners("web-research")).toEqual(["Programador", "Pesquisador"]);
    expect(owners("grilling")).toEqual(["Programador", "Pesquisador", "Revisor"]);
    expect(find("tdd")).toMatchObject({ source: "skill", target: "tdd", label: "Testes primeiro", conversation: false, agents: [{ id: "Programador", icon: "code" }] });
  });

  it("a desligada no agente nao e dele, e sem ninguem o comando nao e atendido", () => {
    const limited = [agent("Programador", "code", "coder", { features: without("coder", "skill.tdd") }), RESEARCHER];

    expect(owners("tdd", limited)).toEqual([]);
    expect(isReachable(find("tdd", limited)!)).toBe(false);
    expect(listed(ALL_KEYS, limited)).not.toContain("tdd");
  });

  it("sem agente nenhum que a tenha, a Conversa atende o que ela mesma usa", () => {
    expect(find("web-research", [REVIEWER])).toMatchObject({ agents: [], conversation: true });
    expect(find("tdd", [REVIEWER])).toMatchObject({ agents: [], conversation: false });
    expect(listed(ALL_KEYS, [REVIEWER])).toContain("web-research");
  });

  it("a skill que pede o computador, ou a tela, so e de quem tem isso ligado", () => {
    const noComputer = agent("Programador", "code", "coder", { features: featuresOf("coder").filter((id) => !id.startsWith("computer.")) });
    const noScreen = agent("Programador", "code", "coder", { features: without("coder", "computer.desktop") });

    expect(owners("diagnosing-bugs", [noComputer])).toEqual([]);
    expect(owners("tdd", [noComputer])).toEqual(["Programador"]);
    expect(owners("agent-desktop", [noScreen])).toEqual([]);
    expect(owners("diagnosing-bugs", [noScreen])).toEqual(["Programador"]);
  });

  it("o agente no Claude (local) nao usa estas skills", () => {
    const local = agent("Programador", "code", "coder", { model: { provider: "claude_code", model: "opus", effort: "medium" } });

    expect(owners("tdd", [local])).toEqual([]);
    expect([local, PROGRAMMER, { ...local, kind: "helper" as const }].map(runsOnLocalClaude)).toEqual([true, false, false]);
  });

  it("a instalada e so dos agentes que a ligaram, e a Conversa nunca a tem", () => {
    const deploy = skill("deploy", { needsComputer: true });
    const recipes = skill("receitas");
    const agents = [{ ...PROGRAMMER, skills: [deploy.id] }, { ...REVIEWER, skills: [recipes.id, deploy.id] }, RESEARCHER];

    expect(owners("deploy", agents, [deploy, recipes])).toEqual(["Programador"]);
    expect(owners("receitas", agents, [deploy, recipes])).toEqual(["Revisor"]);
    expect(find("receitas", TEAM, [recipes])).toMatchObject({ agents: [], conversation: false });
  });

  it("a instalada com o nome de outro comando ganha o prefixo e nao o toma", () => {
    const skills = [skill("providers"), skill("compact"), skill("gmail"), skill("github")];
    const agents = [{ ...PROGRAMMER, skills: skills.map(({ id }) => id) }];
    const names = agentCommands(agents, skills).map(({ name }) => name);

    expect(names).toEqual(expect.arrayContaining(["skill:providers", "skill:compact", "skill:gmail", "github", "skill:github"]));
    expect(new Set(names).size).toBe(names.length);
    expect(find("skill:github", agents, skills)).toMatchObject({ source: "skill", target: "github" });
    expect(find("github", agents, skills)).toMatchObject({ source: "mcp", target: "github" });
  });

  it("a instalada com o nome de uma skill que o app ganhou depois nao vira comando: quem roda e a do app", () => {
    const tdd = skill("tdd");
    const agents = [PROGRAMMER, { ...REVIEWER, skills: [tdd.id] }];

    expect(agentCommands(agents, [tdd]).filter(({ target }) => target === "tdd").map(({ name }) => name)).toEqual(["tdd"]);
    expect(owners("tdd", agents, [tdd])).toEqual(["Programador"]);
  });
});

describe("a lista da pessoa", () => {
  it("os do servidor primeiro, sem agente; o servico sem chave fica de fora", () => {
    const commands = personChatCommands(TEAM, [], new Set());

    expect(personChatCommandsSchema.parse({ commands })).toEqual({ commands });
    expect(commands[0]).toMatchObject({ name: "compact", source: "chat", agents: [] });
    expect(listed(new Set())).toContain("context7");
    for (const name of ["email", "exa", "firecrawl", "github", "ai-memory"]) {
      expect(listed(new Set())).not.toContain(name);
      expect(listed()).toContain(name);
    }
  });
});

describe("ler o comando da mensagem", () => {
  const commands = agentCommands(TEAM, []);

  it("o nome inteiro, com ou sem texto depois e em qualquer caixa", () => {
    expect(readAgentCommand("/tdd corrija o login\ncom teste", commands)).toMatchObject({ command: { target: "tdd" }, argument: "corrija o login\ncom teste" });
    expect(readAgentCommand("  /TDD ", commands)).toMatchObject({ command: { target: "tdd" }, argument: "" });
  });

  it("um pedaco do nome, um caminho ou um texto comum nao e comando", () => {
    for (const text of ["/td x", "/tdd/x", "/etc/hosts está errado", "use /tdd aqui", "tdd", "/"]) expect(readAgentCommand(text, commands)).toBeUndefined();
  });
});
