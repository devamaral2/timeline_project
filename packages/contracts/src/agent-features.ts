/**
 * O que cada agente da pessoa pode usar, recurso por recurso (ADR 0096). O nível de acesso (`AgentRole`) diz o máximo; daqui sai a
 * lista do que a pessoa deixou ligado dentro dele. Quem corta é o worker (`general-agent/features`); as telas só escolhem.
 *
 * `null` no lugar da lista é tudo o que o nível oferece, inclusive o que o app ganhar depois. Uma lista é só o que está nela: um
 * recurso novo do app nasce desligado no agente que a pessoa já ajustou.
 *
 * A pessoa escolhe por cinco permissões (ADR 0102), que são uma leitura do nível e desta lista: ligar ou desligar uma muda os dois.
 */
import type { AgentRole } from "./agent-runs/updates";

/** Na ordem da ficha. `app`, `internet`, `computer` e `tools` são ferramentas do app; `mcp` são os servidores de fora (ADR 0098). */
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

/** O que a pessoa liga ou desliga em "O que pode usar", na ordem da ficha (ADR 0102). */
export const AGENT_PERMISSIONS = [
  { id: "write", label: "Criar e editar itens do app", hint: "Tarefas, artefatos, séries e projetos. Para editar, precisa também de Consultar" },
  { id: "delete", label: "Apagar itens do app", hint: "Tarefas, artefatos e séries. Não dá para desfazer; precisa também de Consultar" },
  { id: "read", label: "Consultar itens do app", hint: "Vê o que está guardado" },
  { id: "internet", label: "Consultar a internet", hint: "Pesquisa e lê páginas" },
  { id: "files", label: "Arquivos do container", hint: "Lê e muda arquivos e roda comandos no computador do agente" },
] as const;
export type AgentPermission = (typeof AGENT_PERMISSIONS)[number]["id"];

interface AgentFeatureSpec {
  id: string;
  group: AgentFeatureGroup;
  /** O menor nível de acesso que o oferece. */
  from: AgentRole;
  label: string;
  hint: string;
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
  { id: "app.tasks", group: "app", from: "organizador", label: "Criar e editar tarefas", hint: "Também conclui e muda o horário", covers: { tools: ["create_task", "update_task", BATCH] }, needs: ["write"] },
  {
    id: "app.artifacts", group: "app", from: "organizador", label: "Criar e editar artefatos", hint: "Notas, sono, treino e conversas resumidas",
    covers: { tools: ["create_artifact", "update_artifact", "save_whatsapp_summary", "save_sleep_night", "save_workout", BATCH] }, needs: ["write"],
  },
  { id: "app.recurrences", group: "app", from: "organizador", label: "Criar e editar séries", hint: "O que se repete na agenda", covers: { tools: ["create_recurrence", "update_recurrence", BATCH] }, needs: ["write"] },
  { id: "app.projects", group: "app", from: "organizador", label: "Criar projetos", hint: "Um projeto novo quando o pedido pede", covers: { tools: ["create_project", BATCH] }, needs: ["write"] },
  {
    id: "app.types", group: "app", from: "organizador", label: "Tipos de artefato seus", hint: "Cria, muda e registra nos seus tipos",
    covers: { tools: ["list_custom_types", "create_custom_type", "update_custom_type", "save_custom_record"] }, needs: ["write"],
  },
  {
    id: "app.delete", group: "app", from: "organizador", label: "Apagar itens do app", hint: "Tarefas, artefatos e séries",
    covers: { tools: ["delete_task", "delete_artifact", "delete_recurrence"] }, needs: ["delete"], optIn: true, asPermission: true,
  },
  { id: "app.schedule", group: "app", from: "organizador", label: "Agendar tarefas do agente", hint: "Você ainda confirma cada uma", covers: { tools: ["create_scheduled_task"] } },
  { id: "app.places", group: "app", from: "organizador", label: "Buscar lugares no mapa", hint: "Endereços para uma tarefa", covers: { tools: ["search_places"] } },
  {
    id: "app.conversation", group: "app", from: "organizador", label: "Organizar a conversa", hint: "Põe num projeto ou manda para revisão",
    covers: { tools: ["set_conversation_project", "send_conversation_to_review"] },
  },
  { id: "app.ask", group: "app", from: "organizador", label: "Fazer perguntas", hint: "Para e pergunta quando falta algo", covers: { tools: ["ask_user"] } },

  { id: "web.read", group: "internet", from: "researcher", label: "Ler páginas", hint: "Abre um endereço e lê o texto", covers: { tools: ["web_read", "web_search"] }, needs: ["internet"] },
  { id: "web.helper", group: "internet", from: "researcher", label: "Chamar o Subagente", hint: "Divide uma pesquisa grande; precisa de Ler páginas", covers: { tools: ["run_sub_agent"] }, needs: ["internet"] },

  { id: "computer.read", group: "computer", from: "coder", label: "Ler arquivos", hint: "Abre e procura nos arquivos do projeto", covers: { tools: ["read", "grep", "find", "ls"] }, needs: ["files"] },
  { id: "computer.write", group: "computer", from: "coder", label: "Mudar arquivos", hint: "Cria e edita arquivos do projeto", covers: { tools: ["write", "edit"] }, needs: ["files"] },
  { id: "computer.terminal", group: "computer", from: "coder", label: "Terminal", hint: "Roda programas no computador", covers: { tools: ["bash"] }, needs: ["files"] },
  { id: "computer.browser", group: "computer", from: "coder", label: "Navegador", hint: "Abre e usa sites", covers: { toolPrefix: "browser_" }, needs: ["files", "internet"] },
  { id: "computer.desktop", group: "computer", from: "coder", label: "Tela inteira", hint: "Usa janelas e programas com mouse e teclado", covers: { toolPrefix: "desktop_" }, needs: ["files"] },

  { id: "tools.codemode", group: "tools", from: "researcher", label: "Scripts com as ferramentas", hint: "Junta várias chamadas num passo, também as dos MCPs", covers: { tools: ["codemode"] } },

  { id: "mcp.exa", group: "mcp", from: "researcher", label: "Exa", hint: "Busca na internet", covers: { mcpServer: "exa" }, needs: ["internet"] },
  { id: "mcp.context7", group: "mcp", from: "researcher", label: "Context7", hint: "Documentação de bibliotecas", covers: { mcpServer: "context7" }, needs: ["internet"] },
  { id: "mcp.firecrawl", group: "mcp", from: "researcher", label: "Firecrawl", hint: "Lê e percorre sites inteiros", covers: { mcpServer: "firecrawl" }, needs: ["internet"] },
  { id: "mcp.github", group: "mcp", from: "coder", label: "GitHub", hint: "Repositórios, issues e pull requests", covers: { mcpServer: "github" }, needs: ["internet"] },
  { id: "mcp.ai-memory", group: "mcp", from: "coder", label: "ai-memory", hint: "Consulta a memória, sem gravar", covers: { mcpServer: "ai-memory" }, needs: ["internet"] },

  { id: "skill.web-research", group: "skills", from: "researcher", label: "Pesquisa na internet", hint: "Como pesquisar e conferir as fontes", covers: { skill: "web-research" }, needs: ["internet"] },
  { id: "skill.grilling", group: "skills", from: "organizador", label: "Questionar um plano", hint: "Faz perguntas até o plano ficar claro", covers: { skill: "grilling" } },
  { id: "skill.to-questionnaire", group: "skills", from: "organizador", label: "Montar um questionário", hint: "Perguntas para outra pessoa responder; só quando você pedir", covers: { skill: "to-questionnaire" } },
  { id: "skill.agent-desktop", group: "skills", from: "coder", label: "Usar programas na tela", hint: "Da Vercel; precisa de Tela inteira", covers: { skill: "agent-desktop" } },
  { id: "skill.diagnosing-bugs", group: "skills", from: "coder", label: "Investigar bugs", hint: "Acha a causa antes de corrigir", covers: { skill: "diagnosing-bugs" } },
  { id: "skill.tdd", group: "skills", from: "coder", label: "Testes primeiro", hint: "Escreve o teste e depois o código", covers: { skill: "tdd" } },
  { id: "skill.code-review", group: "skills", from: "coder", label: "Revisar código", hint: "Confere as regras do projeto e o pedido", covers: { skill: "code-review" } },
  { id: "skill.codebase-design", group: "skills", from: "coder", label: "Desenhar módulos", hint: "Módulos simples de usar e de testar", covers: { skill: "codebase-design" } },
  { id: "skill.domain-modeling", group: "skills", from: "coder", label: "Modelar o domínio", hint: "Termos do projeto e decisões registradas", covers: { skill: "domain-modeling" } },
  { id: "skill.prototype", group: "skills", from: "coder", label: "Fazer um protótipo", hint: "Um teste rápido para decidir algo", covers: { skill: "prototype" } },
  { id: "skill.research", group: "skills", from: "coder", label: "Pesquisa em arquivo", hint: "Pesquisa em fontes primárias e guarda no projeto", covers: { skill: "research" } },
  { id: "skill.pr", group: "skills", from: "coder", label: "Descrever um PR", hint: "O texto de um pull request", covers: { skill: "pr" } },
  { id: "skill.wizard", group: "skills", from: "coder", label: "Criar um passo a passo", hint: "Um assistente de terminal para o que só você faz", covers: { skill: "wizard" } },
  { id: "skill.writing-for-agents", group: "skills", from: "coder", label: "Escrever para agentes", hint: "Skills, AGENTS.md e CLAUDE.md", covers: { skill: "writing-for-agents" } },
  { id: "skill.grill-with-docs", group: "skills", from: "coder", label: "Questionar e documentar", hint: "Questiona o plano e registra as decisões; só quando você pedir", covers: { skill: "grill-with-docs" } },
  { id: "skill.to-spec", group: "skills", from: "coder", label: "Transformar em spec", hint: "Escreve a spec da conversa; só quando você pedir", covers: { skill: "to-spec" } },
  { id: "skill.to-tickets", group: "skills", from: "coder", label: "Dividir em tickets", hint: "Quebra uma spec em tarefas; só quando você pedir", covers: { skill: "to-tickets" } },
  { id: "skill.implement", group: "skills", from: "coder", label: "Implementar um ticket", hint: "Faz o que o ticket pede; só quando você pedir", covers: { skill: "implement" } },
  { id: "skill.implement-spec", group: "skills", from: "coder", label: "Implementar uma spec", hint: "Faz todos os tickets da spec; só quando você pedir", covers: { skill: "implement-spec" } },
  { id: "skill.triage", group: "skills", from: "coder", label: "Triar issues", hint: "Organiza issues e PRs de fora; só quando você pedir", covers: { skill: "triage" } },
  { id: "skill.wayfinder", group: "skills", from: "coder", label: "Mapear um trabalho grande", hint: "Divide em decisões e resolve uma a uma; só quando você pedir", covers: { skill: "wayfinder" } },
  { id: "skill.improve-codebase-architecture", group: "skills", from: "coder", label: "Melhorar a arquitetura", hint: "Procura o que simplificar no projeto; só quando você pedir", covers: { skill: "improve-codebase-architecture" } },
  { id: "skill.retro", group: "skills", from: "coder", label: "Fazer a retrospectiva", hint: "O que melhorar depois de uma sessão; só quando você pedir", covers: { skill: "retro" } },
  { id: "skill.handoff", group: "skills", from: "coder", label: "Passar o trabalho adiante", hint: "Resume a conversa para outro agente; só quando você pedir", covers: { skill: "handoff" } },
  { id: "skill.teach", group: "skills", from: "coder", label: "Ensinar um assunto", hint: "Aulas guardadas no projeto; só quando você pedir", covers: { skill: "teach" } },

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

/**
 * Liga ou desliga uma permissão. Ligar traz tudo o que ela libera; desligar tira tudo o que precisa dela. O resto fica como a
 * pessoa deixou, e o que só o nível novo oferece chega ligado.
 */
export function withPermission(reach: AgentReach, permission: AgentPermission, on: boolean): AgentReach {
  const others = permissionsOf(reach).filter((id) => id !== permission);
  const permissions = on ? [...others, permission] : others;
  const access = levelOf(permissions);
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
