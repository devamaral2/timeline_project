/**
 * O que cada agente da pessoa pode usar, recurso por recurso (ADR 0096). O nível de acesso (`AgentRole`) diz o máximo; daqui sai a
 * lista do que a pessoa deixou ligado dentro dele. Quem corta é o worker (`general-agent/features`); as telas só escolhem.
 *
 * `null` no lugar da lista é tudo o que o nível oferece, inclusive o que o app ganhar depois. Uma lista é só o que está nela: um
 * recurso novo do app nasce desligado no agente que a pessoa já ajustou.
 *
 * A pessoa escolhe por cinco permissões (ADR 0109), que são uma leitura do nível e desta lista: ligar ou desligar uma muda os dois.
 */
import type { AgentRole } from "./agent-runs/updates";

/** Na ordem da ficha. `app`, `internet`, `computer` e `tools` são ferramentas do app; `mcp` são os servidores de fora (ADR 0108). */
export const AGENT_FEATURE_GROUPS = ["app", "internet", "computer", "tools", "mcp", "skills", "commands"] as const;
export type AgentFeatureGroup = (typeof AGENT_FEATURE_GROUPS)[number];

/** O que um recurso libera no worker. Uma ferramenta em mais de um recurso só existe com todos eles ligados. */
export interface AgentFeatureCover {
  /** As ferramentas pelo nome, como o modelo as vê. */
  tools?: readonly string[];
  /** Todas as ferramentas cujo nome começa assim. */
  toolPrefix?: string;
  /** Um servidor de `apps/worker/config/mcp.json`. */
  mcpServer?: string;
  /** Uma pasta de `apps/worker/skills`. */
  skill?: string;
  /** Um comando com barra do chat, que o servidor entende. */
  command?: "email" | "compact";
}

/** O que a pessoa liga ou desliga em "O que pode usar", na ordem da ficha (ADR 0109). */
export const AGENT_PERMISSIONS = [
  { id: "write", label: "Criar e editar itens do app", hint: "Tarefas, artefatos, séries e projetos. Para editar, precisa também de Consultar" },
  { id: "delete", label: "Apagar itens do app", hint: "Tarefas, artefatos e séries. Não dá para desfazer; precisa também de Consultar" },
  { id: "read", label: "Consultar itens do app", hint: "Vê o que está guardado" },
  { id: "internet", label: "Consultar a internet", hint: "Pesquisa e lê páginas" },
  { id: "files", label: "Arquivos do container", hint: "Lê e muda arquivos e roda comandos no computador do agente" },
] as const;
export type AgentPermission = (typeof AGENT_PERMISSIONS)[number]["id"];

/** O que falta para um recurso ligado valer, dito à parte do texto dele: a pessoa pedir pelo nome, ou a tela inteira ligada. */
export type AgentFeatureCondition = "asked" | "desktop";

/** Do que uma skill do app trata: os grupos da aba Skills, na ordem dela. */
export const AGENT_SKILL_TOPICS = ["internet", "computer", "code", "planning", "conversation"] as const;
export type AgentSkillTopic = (typeof AGENT_SKILL_TOPICS)[number];

/** Os assuntos que a ficha mostra com `#` e usa para filtrar. São nossos: nem o `SKILL.md` nem o servidor MCP os traz. */
export type AgentFeatureTag =
  | "agentes" | "arquivos" | "artefatos" | "bugs" | "busca" | "design" | "docs" | "github" | "issues" | "memória" | "páginas"
  | "perguntas" | "projetos" | "revisão" | "saúde" | "scripts" | "séries" | "tarefas" | "tela";

interface AgentFeatureSpec {
  id: string;
  group: AgentFeatureGroup;
  /** O menor nível de acesso que o oferece. */
  from: AgentRole;
  /** Na skill e no servidor MCP, o nome e a descrição são os deles, sem traduzir; um teste do worker os compara com os arquivos. */
  label: string;
  hint: string;
  /** Só nas skills. */
  topic?: AgentSkillTopic;
  /** Ficam sem elas os comandos e o que a ficha só mostra como permissão. */
  tags?: readonly AgentFeatureTag[];
  condition?: AgentFeatureCondition;
  covers: AgentFeatureCover;
  /** As permissões que ele pede: sem uma delas, desliga. O que não pede nenhuma fica só com o próprio interruptor. */
  needs?: readonly AgentPermission[];
  /** Nunca vem ligado por padrão: `null` não o inclui, e só a pessoa o liga. */
  optIn?: true;
  /** A permissão é o interruptor dele: não se repete entre os recursos da ficha. */
  asPermission?: true;
}

/** `apply_changes` grava tarefas, artefatos, séries e projetos numa chamada só: some se qualquer um dos quatro estiver desligado. */
const BATCH = "apply_changes";

/** Na ordem da ficha. */
export const AGENT_FEATURES = [
  {
    id: "app.read", group: "app", from: "organizador", label: "Consultar itens do app", hint: "Tarefas, artefatos, séries e projetos",
    covers: { tools: ["list_agenda_tasks", "list_tracked_tasks", "list_artifacts", "list_recurrences", "list_projects", "get_task", "get_artifact", "get_recurrence"] }, needs: ["read"], asPermission: true,
  },
  { id: "app.tasks", group: "app", from: "organizador", label: "Criar e editar tarefas", tags: ["tarefas"], hint: "Também conclui e muda o horário", covers: { tools: ["create_task", "update_task", BATCH] }, needs: ["write"] },
  {
    id: "app.artifacts", group: "app", from: "organizador", label: "Criar e editar artefatos", tags: ["artefatos", "saúde"], hint: "Notas, sono, treino e conversas resumidas",
    covers: { tools: ["create_artifact", "update_artifact", "save_whatsapp_summary", "save_sleep_night", "save_workout", BATCH] }, needs: ["write"],
  },
  { id: "app.recurrences", group: "app", from: "organizador", label: "Criar e editar séries", tags: ["séries"], hint: "O que se repete na agenda", covers: { tools: ["create_recurrence", "update_recurrence", BATCH] }, needs: ["write"] },
  { id: "app.projects", group: "app", from: "organizador", label: "Criar projetos", tags: ["projetos"], hint: "Um projeto novo quando o pedido pede", covers: { tools: ["create_project", BATCH] }, needs: ["write"] },
  {
    id: "app.types", group: "app", from: "organizador", label: "Tipos de artefato seus", tags: ["artefatos"], hint: "Cria, muda e registra nos seus tipos",
    covers: { tools: ["list_custom_types", "create_custom_type", "update_custom_type", "save_custom_record"] }, needs: ["write"],
  },
  {
    id: "app.delete", group: "app", from: "organizador", label: "Apagar itens do app", hint: "Tarefas, artefatos e séries",
    covers: { tools: ["delete_task", "delete_artifact", "delete_recurrence"] }, needs: ["delete"], optIn: true, asPermission: true,
  },
  { id: "app.schedule", group: "app", from: "organizador", label: "Agendar tarefas do agente", tags: ["tarefas"], hint: "Você ainda confirma cada uma", covers: { tools: ["create_scheduled_task"] } },
  { id: "app.places", group: "app", from: "organizador", label: "Buscar lugares no mapa", tags: ["tarefas"], hint: "Endereços para uma tarefa", covers: { tools: ["search_places"] } },
  {
    id: "app.conversation", group: "app", from: "organizador", label: "Organizar a conversa", tags: ["projetos", "revisão"], hint: "Põe num projeto ou manda para revisão",
    covers: { tools: ["set_conversation_project", "send_conversation_to_review"] },
  },
  { id: "app.ask", group: "app", from: "organizador", label: "Fazer perguntas", tags: ["perguntas"], hint: "Para e pergunta quando falta algo", covers: { tools: ["ask_user"] } },

  { id: "web.read", group: "internet", from: "researcher", label: "Ler páginas", tags: ["páginas", "busca"], hint: "Abre um endereço e lê o texto", covers: { tools: ["web_read", "web_search"] }, needs: ["internet"] },
  { id: "web.helper", group: "internet", from: "researcher", label: "Chamar o Subagente", tags: ["agentes"], hint: "Divide uma pesquisa grande; precisa de Ler páginas", covers: { tools: ["run_sub_agent"] }, needs: ["internet"] },

  { id: "computer.read", group: "computer", from: "coder", label: "Ler arquivos", tags: ["arquivos", "busca"], hint: "Abre e procura nos arquivos do projeto", covers: { tools: ["read", "grep", "find", "ls"] }, needs: ["files"] },
  { id: "computer.write", group: "computer", from: "coder", label: "Mudar arquivos", tags: ["arquivos"], hint: "Cria e edita arquivos do projeto", covers: { tools: ["write", "edit"] }, needs: ["files"] },
  { id: "computer.terminal", group: "computer", from: "coder", label: "Terminal", tags: ["scripts"], hint: "Roda programas no computador", covers: { tools: ["bash"] }, needs: ["files"] },
  { id: "computer.browser", group: "computer", from: "coder", label: "Navegador", tags: ["tela", "páginas"], hint: "Abre e usa sites", covers: { toolPrefix: "browser_" }, needs: ["files", "internet"] },
  { id: "computer.desktop", group: "computer", from: "coder", label: "Tela inteira", tags: ["tela"], hint: "Usa janelas e programas com mouse e teclado", covers: { toolPrefix: "desktop_" }, needs: ["files"] },

  { id: "tools.codemode", group: "tools", from: "researcher", label: "Scripts com as ferramentas", tags: ["scripts"], hint: "Junta várias chamadas num passo, também as dos MCPs", covers: { tools: ["codemode"] } },

  { id: "mcp.exa", group: "mcp", from: "researcher", label: "exa", tags: ["busca", "páginas"], hint: "Web search (Exa) with domain, date and category filters, and page reading as markdown.", covers: { mcpServer: "exa" }, needs: ["internet"] },
  { id: "mcp.context7", group: "mcp", from: "researcher", label: "context7", tags: ["docs"], hint: "Up-to-date documentation of libraries and frameworks: resolve the library, then query its docs.", covers: { mcpServer: "context7" }, needs: ["internet"] },
  { id: "mcp.firecrawl", group: "mcp", from: "researcher", label: "firecrawl", tags: ["busca", "páginas"], hint: "Firecrawl: search, scrape, map and crawl of web pages.", covers: { mcpServer: "firecrawl" }, needs: ["internet"] },
  { id: "mcp.github", group: "mcp", from: "coder", label: "github", tags: ["github", "issues"], hint: "GitHub with a personal token: repositories, files, issues, pull requests and actions.", covers: { mcpServer: "github" }, needs: ["internet"] },
  { id: "mcp.ai-memory", group: "mcp", from: "coder", label: "ai-memory", tags: ["memória"], hint: "Persistent memory (ai-memory): memory_query, memory_read_page and the other memory tools.", covers: { mcpServer: "ai-memory" }, needs: ["internet"] },

  {
    id: "skill.web-research", group: "skills", from: "researcher", label: "web-research", topic: "internet", tags: ["busca"], covers: { skill: "web-research" }, needs: ["internet"],
    hint: "Playbook de pesquisa na internet com integridade: buscar em paralelo, ler a fonte primária, PDFs e páginas dinâmicas, conferir dados vivos, números e divergências entre fontes. Use sempre que a tarefa pedir buscar, cruzar ou validar informação atual da web (preços, rankings, versões, notícias, APIs públicas).",
  },
  {
    id: "skill.grilling", group: "skills", from: "organizador", label: "grilling", topic: "planning", tags: ["perguntas"], covers: { skill: "grilling" },
    hint: "Grill the user relentlessly about a plan, decision, or idea. Use when the user wants to stress-test their thinking, or uses any 'grill' trigger phrases.",
  },
  {
    id: "skill.to-questionnaire", group: "skills", from: "organizador", label: "to-questionnaire", topic: "planning", tags: ["perguntas"], condition: "asked", covers: { skill: "to-questionnaire" },
    hint: "Turn a decision you can't fully answer into a questionnaire for someone else to fill in.",
  },
  {
    id: "skill.agent-desktop", group: "skills", from: "coder", label: "agent-desktop", topic: "computer", tags: ["tela"], condition: "desktop", covers: { skill: "agent-desktop" },
    hint: "Operate the programs on the person's computer screen through the accessibility tree, with the desktop_* tools. Use for desktop GUI tasks: observe controls, click, edit fields, navigate menus, manage windows or launch apps.",
  },
  {
    id: "skill.diagnosing-bugs", group: "skills", from: "coder", label: "diagnosing-bugs", topic: "code", tags: ["bugs"], covers: { skill: "diagnosing-bugs" },
    hint: "Diagnosis loop for hard bugs and performance regressions. Use when the user says \"diagnose\"/\"debug this\", or reports something broken/throwing/failing/slow.",
  },
  {
    id: "skill.tdd", group: "skills", from: "coder", label: "tdd", topic: "code", tags: ["bugs"], covers: { skill: "tdd" },
    hint: "Test-driven development. Use when the user wants to build features or fix bugs test-first, mentions \"red-green-refactor\", or wants integration tests.",
  },
  {
    id: "skill.code-review", group: "skills", from: "coder", label: "code-review", topic: "code", tags: ["revisão", "github"], covers: { skill: "code-review" },
    hint: "Review the changes since a fixed point (commit, branch, tag, or merge-base) along two axes: Standards (does the code follow this repo's documented coding standards?) and Spec (does the code match what the originating issue/spec asked for?). Runs both reviews in parallel sub-agents and reports them side by side. Use when the user wants to review a branch, a PR, work-in-progress changes, or asks to \"review since X\".",
  },
  {
    id: "skill.codebase-design", group: "skills", from: "coder", label: "codebase-design", topic: "code", tags: ["design"], covers: { skill: "codebase-design" },
    hint: "Shared vocabulary for designing deep modules. Use when the user wants to design or improve a module's interface, find deepening opportunities, decide where a seam goes, make code more testable or AI-navigable, or when another skill needs the deep-module vocabulary.",
  },
  {
    id: "skill.domain-modeling", group: "skills", from: "coder", label: "domain-modeling", topic: "code", tags: ["docs"], covers: { skill: "domain-modeling" },
    hint: "Build and sharpen a project's domain model. Use when discussing codebase terminology, writing or editing a GLOSSARY.md, or recording or editing an ADR.",
  },
  {
    id: "skill.prototype", group: "skills", from: "coder", label: "prototype", topic: "planning", tags: ["design"], covers: { skill: "prototype" },
    hint: "Build a throwaway prototype to answer a design question. Use when the user wants to sanity-check whether a state model or logic feels right, or explore what a UI should look like.",
  },
  {
    id: "skill.research", group: "skills", from: "coder", label: "research", topic: "internet", tags: ["busca", "docs"], covers: { skill: "research" },
    hint: "Investigate a question against high-trust primary sources and capture the findings as a Markdown file in the repo. Use when the user wants a topic researched, docs or API facts gathered, or reading legwork delegated to a background agent.",
  },
  {
    id: "skill.pr", group: "skills", from: "coder", label: "pr", topic: "code", tags: ["github"], covers: { skill: "pr" },
    hint: "Use when writing a PR body.",
  },
  {
    id: "skill.wizard", group: "skills", from: "coder", label: "wizard", topic: "computer", tags: ["scripts"], covers: { skill: "wizard" },
    hint: "Generate an interactive bash wizard that walks a human through steps only they can perform. Use when provisioning infrastructure, setting up credentials or CI secrets, walking an unfamiliar third-party dashboard, or running a one-off migration or cutover. Don't invoke this for steps the agent can perform itself.",
  },
  {
    id: "skill.writing-for-agents", group: "skills", from: "coder", label: "writing-for-agents", topic: "code", tags: ["docs", "agentes"], covers: { skill: "writing-for-agents" },
    hint: "Writing documents for agents. Use when creating or editing skills, or modifying AGENTS.md or CLAUDE.md.",
  },
  {
    id: "skill.grill-with-docs", group: "skills", from: "coder", label: "grill-with-docs", topic: "planning", tags: ["perguntas", "docs"], condition: "asked", covers: { skill: "grill-with-docs" },
    hint: "A relentless interview to sharpen a plan or design, which also creates docs (ADR's and glossary) as we go.",
  },
  {
    id: "skill.to-spec", group: "skills", from: "coder", label: "to-spec", topic: "planning", tags: ["issues"], condition: "asked", covers: { skill: "to-spec" },
    hint: "Turn the current conversation into a spec and publish it to the project issue tracker: no interview, just synthesis of what you've already discussed.",
  },
  {
    id: "skill.to-tickets", group: "skills", from: "coder", label: "to-tickets", topic: "planning", tags: ["issues"], condition: "asked", covers: { skill: "to-tickets" },
    hint: "Break a plan, spec, or the current conversation into a set of tracer-bullet tickets, each declaring its blocking edges, published to the configured tracker (edges as text in one file per ticket locally, or native blocking links on a real tracker).",
  },
  {
    id: "skill.implement", group: "skills", from: "coder", label: "implement", topic: "code", tags: ["issues"], condition: "asked", covers: { skill: "implement" },
    hint: "Implement a piece of work based on a spec or set of tickets.",
  },
  {
    id: "skill.implement-spec", group: "skills", from: "coder", label: "implement-spec", topic: "code", tags: ["issues"], condition: "asked", covers: { skill: "implement-spec" },
    hint: "Implement the result of /to-spec and /to-tickets in code.",
  },
  {
    id: "skill.triage", group: "skills", from: "coder", label: "triage", topic: "planning", tags: ["issues", "github"], condition: "asked", covers: { skill: "triage" },
    hint: "Move issues and external PRs through a state machine of triage roles, categorise, verify, grill if needed, and write agent-ready briefs.",
  },
  {
    id: "skill.wayfinder", group: "skills", from: "coder", label: "wayfinder", topic: "planning", tags: ["issues"], condition: "asked", covers: { skill: "wayfinder" },
    hint: "Plan a huge chunk of work (more than one agent session can hold) as a shared map of decision tickets on your issue tracker, and resolve them one at a time until the way to the destination is clear.",
  },
  {
    id: "skill.improve-codebase-architecture", group: "skills", from: "coder", label: "improve-codebase-architecture", topic: "code", tags: ["design"], condition: "asked", covers: { skill: "improve-codebase-architecture" },
    hint: "Scan a codebase for deepening opportunities, present them as a visual HTML report, then grill through whichever one you pick.",
  },
  {
    id: "skill.retro", group: "skills", from: "coder", label: "retro", topic: "conversation", tags: ["revisão"], condition: "asked", covers: { skill: "retro" },
    hint: "Conduct a retrospective on a coding session.",
  },
  {
    id: "skill.handoff", group: "skills", from: "coder", label: "handoff", topic: "conversation", tags: ["memória", "agentes"], condition: "asked", covers: { skill: "handoff" },
    hint: "Compact the current conversation into a handoff document for another agent to pick up.",
  },
  {
    id: "skill.teach", group: "skills", from: "coder", label: "teach", topic: "conversation", tags: ["docs"], condition: "asked", covers: { skill: "teach" },
    hint: "Teach the user a new skill or concept, within this workspace.",
  },

  { id: "command.email", group: "commands", from: "organizador", label: "/email", hint: "Liga o Gmail na conversa", covers: { command: "email" } },
  { id: "command.compact", group: "commands", from: "organizador", label: "/compact", hint: "Resume a conversa até aqui", covers: { command: "compact" } },
] as const satisfies readonly AgentFeatureSpec[];

export type AgentFeatureId = (typeof AGENT_FEATURES)[number]["id"];
export const AGENT_FEATURE_IDS = AGENT_FEATURES.map((feature) => feature.id) as [AgentFeatureId, ...AgentFeatureId[]];
export const isAgentFeatureId = (value: string): value is AgentFeatureId => (AGENT_FEATURE_IDS as readonly string[]).includes(value);

/** O nome do recurso como a ficha e o prompt o dizem. */
export function agentFeatureLabel(id: AgentFeatureId): string {
  return AGENT_FEATURES.find((feature) => feature.id === id)?.label ?? id;
}

export const agentFeatureCondition = (id: AgentFeatureId): AgentFeatureCondition | undefined => SPECS.find((feature) => feature.id === id)?.condition;
export const agentFeatureTags = (id: AgentFeatureId): readonly AgentFeatureTag[] => SPECS.find((feature) => feature.id === id)?.tags ?? [];
export const agentSkillTopic = (id: AgentFeatureId): AgentSkillTopic | undefined => SPECS.find((feature) => feature.id === id)?.topic;

const LEVELS: readonly AgentRole[] = ["organizador", "researcher", "coder"];

const SPECS: readonly (Omit<AgentFeatureSpec, "id"> & { id: AgentFeatureId })[] = AGENT_FEATURES;

/** O que um nível de acesso oferece, na ordem da ficha. */
export function featuresOf(access: AgentRole): AgentFeatureId[] {
  return SPECS.filter((feature) => LEVELS.indexOf(feature.from) <= LEVELS.indexOf(access)).map((feature) => feature.id);
}

/** O que vem ligado quando a pessoa não escolheu nada: tudo o que o nível oferece, menos o que só ela liga (`optIn`). */
export function defaultFeaturesOf(access: AgentRole): AgentFeatureId[] {
  const optIn = SPECS.filter((feature) => feature.optIn).map((feature) => feature.id);
  return featuresOf(access).filter((id) => !optIn.includes(id));
}

/** Os recursos que a ficha mostra um a um: os que não são, sozinhos, uma permissão inteira. */
export const switchesOf = (access: AgentRole): AgentFeatureId[] =>
  featuresOf(access).filter((id) => !SPECS.some((feature) => feature.id === id && feature.asPermission));

/** A lista como fica guardada: só o que o nível oferece, sem repetir, na ordem da ficha. Exatamente o que vem ligado é `null`. */
export function storedFeatures(access: AgentRole, features: readonly AgentFeatureId[] | null): AgentFeatureId[] | null {
  if (features === null) return null;
  const kept = featuresOf(access).filter((id) => features.includes(id));
  const usual = defaultFeaturesOf(access);
  return kept.length === usual.length && kept.every((id, index) => id === usual[index]) ? null : kept;
}

/** O que está ligado, com `null` já aberto. */
export const enabledFeatures = (access: AgentRole, features: readonly AgentFeatureId[] | null): AgentFeatureId[] =>
  features === null ? defaultFeaturesOf(access) : featuresOf(access).filter((id) => features.includes(id));

/** Se o agente usa um servidor de `apps/worker/config/mcp.json`: o nível o oferece e a pessoa não o desligou. */
export const allowsMcpServer = (access: AgentRole, features: readonly AgentFeatureId[] | null, server: string): boolean =>
  enabledFeatures(access, features).some((id) => AGENT_FEATURES.some(({ id: own, covers }: { id: string; covers: AgentFeatureCover }) => own === id && covers.mcpServer === server));

/** Trocar o nível guarda o que a pessoa já desligou; o que só o nível novo oferece chega ligado. */
export function featuresAfterAccess(from: AgentRole, to: AgentRole, features: readonly AgentFeatureId[] | null): AgentFeatureId[] | null {
  if (features === null) return null;
  const before = featuresOf(from);
  return storedFeatures(to, featuresOf(to).filter((id) => !before.includes(id) || features.includes(id)));
}

/** O que as cinco permissões leem e mudam num agente. */
export interface AgentReach {
  access: AgentRole;
  features: AgentFeatureId[] | null;
}

/**
 * As permissões ligadas: aquelas de que algum recurso ligado precisa. Uma skill é só texto e não conta: a de pesquisa, sozinha, não
 * abre a internet.
 */
export function permissionsOf({ access, features }: AgentReach): AgentPermission[] {
  const on = enabledFeatures(access, features);
  const needed = SPECS.filter(({ id, covers }) => covers.skill === undefined && on.includes(id)).flatMap(({ needs }) => needs ?? []);
  return AGENT_PERMISSIONS.map(({ id }) => id).filter((id) => needed.includes(id));
}

/** O nível que as permissões pedem: arquivos só no computador do agente, internet a partir do pesquisador. */
function levelOf(permissions: readonly AgentPermission[]): AgentRole {
  if (permissions.includes("files")) return "coder";
  return permissions.includes("internet") ? "researcher" : "organizador";
}

/** A permissão que segura cada nível: só desligá-la o baixa. */
const LEVEL_PERMISSION: Partial<Record<AgentRole, AgentPermission>> = { coder: "files", researcher: "internet" };

/**
 * Liga ou desliga uma permissão. Ligar traz tudo o que ela libera; desligar tira tudo o que precisa dela. O resto fica como a
 * pessoa deixou, e o que só o nível novo oferece chega ligado. O nível não cai por causa de outra permissão: quem desligou um por um
 * os recursos do computador continua com as skills de código e o GitHub.
 */
export function withPermission(reach: AgentReach, permission: AgentPermission, on: boolean): AgentReach {
  const others = permissionsOf(reach).filter((id) => id !== permission);
  const permissions = on ? [...others, permission] : others;
  const needed = levelOf(permissions);
  const lowers = !on && LEVEL_PERMISSION[reach.access] === permission;
  const access = lowers || LEVELS.indexOf(needed) > LEVELS.indexOf(reach.access) ? needed : reach.access;
  const before = featuresOf(reach.access);
  const current = enabledFeatures(reach.access, reach.features);
  const kept = SPECS.filter(({ id, needs = [] }) => {
    if (!needs.every((need) => permissions.includes(need))) return false;
    return needs.includes(permission) || current.includes(id) || !before.includes(id);
  });
  return { access, features: storedFeatures(access, kept.map(({ id }) => id)) };
}

/** Os programas do terminal que a ficha sugere. A pessoa escreve o nome de qualquer outro. */
export const SUGGESTED_PROGRAMS = [
  "git", "gh", "node", "npm", "npx", "pnpm", "python3", "pip", "make", "curl", "cat", "grep", "rg", "find", "sed", "jq", "ls", "mkdir", "cp", "mv", "rm",
] as const;
export const MAX_PROGRAMS = 60;
export const MAX_PROGRAM_NAME = 40;
/** O nome de um programa: sem pasta, espaço nem nada que o shell leia de outro jeito. */
export const PROGRAM_NAME = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;

export const isProgramName = (value: string): boolean => value.length <= MAX_PROGRAM_NAME && PROGRAM_NAME.test(value);

/** A pasta em `apps/worker/skills` da skill que um recurso liga; `undefined` quando o id não é o de uma skill do app. */
export const appSkillOf = (featureId: string): string | undefined =>
  AGENT_FEATURES.map(({ id, covers }: { id: string; covers: AgentFeatureCover }) => ({ id, skill: covers.skill })).find(({ id }) => id === featureId)?.skill;

/** Os nomes das skills que vêm com o app: uma instalada não os toma. */
export const APP_SKILL_NAMES: readonly string[] = AGENT_FEATURES.flatMap(({ covers }: { covers: AgentFeatureCover }) => covers.skill ?? []);
