/**
 * O que cada agente da pessoa pode usar, recurso por recurso (ADR 0095). O nível de acesso (`AgentRole`) diz o máximo; daqui sai a
 * lista do que a pessoa deixou ligado dentro dele. Quem corta é o worker (`general-agent/features`); as telas só escolhem.
 *
 * `null` no lugar da lista é tudo o que o nível oferece, inclusive o que o app ganhar depois. Uma lista é só o que está nela: um
 * recurso novo do app nasce desligado no agente que a pessoa já ajustou.
 */
import type { AgentRole } from "./agent-runs/updates";

export const AGENT_FEATURE_GROUPS = ["app", "internet", "tools", "skills", "computer", "commands"] as const;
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

interface AgentFeatureSpec {
  id: string;
  group: AgentFeatureGroup;
  /** O menor nível de acesso que o oferece. */
  from: AgentRole;
  label: string;
  hint: string;
  covers: AgentFeatureCover;
}

/** `apply_changes` grava tarefas, artefatos, séries e projetos numa chamada só: some se qualquer um dos quatro estiver desligado. */
const BATCH = "apply_changes";

/** Na ordem da ficha. */
export const AGENT_FEATURES = [
  {
    id: "app.read", group: "app", from: "organizador", label: "Ver o que está guardado", hint: "Tarefas, artefatos, séries e projetos",
    covers: { tools: ["list_agenda_tasks", "list_tracked_tasks", "list_artifacts", "list_recurrences", "list_projects", "get_task", "get_artifact", "get_recurrence"] },
  },
  { id: "app.tasks", group: "app", from: "organizador", label: "Criar e editar tarefas", hint: "Também conclui e muda o horário", covers: { tools: ["create_task", "update_task", BATCH] } },
  {
    id: "app.artifacts", group: "app", from: "organizador", label: "Criar e editar artefatos", hint: "Notas, sono, treino e conversas resumidas",
    covers: { tools: ["create_artifact", "update_artifact", "save_whatsapp_summary", "save_sleep_night", "save_workout", BATCH] },
  },
  { id: "app.recurrences", group: "app", from: "organizador", label: "Criar e editar séries", hint: "O que se repete na agenda", covers: { tools: ["create_recurrence", "update_recurrence", BATCH] } },
  { id: "app.projects", group: "app", from: "organizador", label: "Criar projetos", hint: "Um projeto novo quando o pedido pede", covers: { tools: ["create_project", BATCH] } },
  {
    id: "app.types", group: "app", from: "organizador", label: "Tipos de artefato seus", hint: "Cria, muda e registra nos seus tipos",
    covers: { tools: ["list_custom_types", "create_custom_type", "update_custom_type", "save_custom_record"] },
  },
  { id: "app.schedule", group: "app", from: "organizador", label: "Agendar tarefas do agente", hint: "Você ainda confirma cada uma", covers: { tools: ["create_scheduled_task"] } },
  { id: "app.places", group: "app", from: "organizador", label: "Buscar lugares no mapa", hint: "Endereços para uma tarefa", covers: { tools: ["search_places"] } },
  {
    id: "app.conversation", group: "app", from: "organizador", label: "Organizar a conversa", hint: "Põe num projeto ou manda para revisão",
    covers: { tools: ["set_conversation_project", "send_conversation_to_review"] },
  },
  { id: "app.ask", group: "app", from: "organizador", label: "Fazer perguntas", hint: "Para e pergunta quando falta algo", covers: { tools: ["ask_user"] } },

  { id: "web.read", group: "internet", from: "researcher", label: "Ler páginas", hint: "Abre um endereço e lê o texto", covers: { tools: ["web_read", "web_search"] } },
  { id: "web.helper", group: "internet", from: "researcher", label: "Chamar o Subagente", hint: "Divide uma pesquisa grande; precisa de Ler páginas", covers: { tools: ["run_sub_agent"] } },

  { id: "mcp.exa", group: "tools", from: "researcher", label: "Exa", hint: "Busca na internet", covers: { mcpServer: "exa" } },
  { id: "mcp.context7", group: "tools", from: "researcher", label: "Context7", hint: "Documentação de bibliotecas", covers: { mcpServer: "context7" } },
  { id: "mcp.firecrawl", group: "tools", from: "researcher", label: "Firecrawl", hint: "Lê e percorre sites inteiros", covers: { mcpServer: "firecrawl" } },
  { id: "mcp.github", group: "tools", from: "coder", label: "GitHub", hint: "Repositórios, issues e pull requests", covers: { mcpServer: "github" } },
  { id: "mcp.ai-memory", group: "tools", from: "coder", label: "ai-memory", hint: "Consulta a memória, sem gravar", covers: { mcpServer: "ai-memory" } },
  { id: "tools.codemode", group: "tools", from: "researcher", label: "Scripts com as ferramentas", hint: "Junta várias chamadas num passo", covers: { tools: ["codemode"] } },

  { id: "skill.web-research", group: "skills", from: "researcher", label: "Pesquisa na internet", hint: "Como pesquisar e conferir as fontes", covers: { skill: "web-research" } },

  { id: "computer.read", group: "computer", from: "coder", label: "Ler arquivos", hint: "Abre e procura nos arquivos do projeto", covers: { tools: ["read", "grep", "find", "ls"] } },
  { id: "computer.write", group: "computer", from: "coder", label: "Mudar arquivos", hint: "Cria e edita arquivos do projeto", covers: { tools: ["write", "edit"] } },
  { id: "computer.terminal", group: "computer", from: "coder", label: "Terminal", hint: "Roda programas no computador", covers: { tools: ["bash"] } },
  { id: "computer.browser", group: "computer", from: "coder", label: "Navegador", hint: "Abre e usa sites", covers: { toolPrefix: "browser_" } },
  { id: "computer.desktop", group: "computer", from: "coder", label: "Tela inteira", hint: "Usa janelas e programas com mouse e teclado", covers: { toolPrefix: "desktop_" } },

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

const LEVELS: readonly AgentRole[] = ["organizador", "researcher", "coder"];

/** O que um nível de acesso oferece, na ordem da ficha. */
export function featuresOf(access: AgentRole): AgentFeatureId[] {
  return AGENT_FEATURES.filter((feature) => LEVELS.indexOf(feature.from) <= LEVELS.indexOf(access)).map((feature) => feature.id);
}

/** A lista como fica guardada: só o que o nível oferece, sem repetir, na ordem da ficha. Tudo ligado é `null`. */
export function storedFeatures(access: AgentRole, features: readonly AgentFeatureId[] | null): AgentFeatureId[] | null {
  if (features === null) return null;
  const offered = featuresOf(access);
  const kept = offered.filter((id) => features.includes(id));
  return kept.length === offered.length ? null : kept;
}

/** O que está ligado, com `null` já aberto. */
export const enabledFeatures = (access: AgentRole, features: readonly AgentFeatureId[] | null): AgentFeatureId[] =>
  featuresOf(access).filter((id) => features === null || features.includes(id));

/** Trocar o nível guarda o que a pessoa já desligou; o que só o nível novo oferece chega ligado. */
export function featuresAfterAccess(from: AgentRole, to: AgentRole, features: readonly AgentFeatureId[] | null): AgentFeatureId[] | null {
  if (features === null) return null;
  const before = featuresOf(from);
  return storedFeatures(to, featuresOf(to).filter((id) => !before.includes(id) || features.includes(id)));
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
