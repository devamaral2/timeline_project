/**
 * Os comandos da barra "/" do chat (ADR 0106). Há dois tipos:
 *
 * - os **do app** (`APP_CHAT_COMMANDS`), que a própria tela executa: abrir uma tela, trocar o tema, começar outra conversa. Não viram
 *   mensagem. A lista é fechada e igual em todo cliente;
 * - os **da pessoa** (`personChatCommands`), que vão como mensagem e o servidor entende: `/compact`, `/email`, e um por skill e por
 *   servidor MCP que algum agente dela tem ligado. Saem de `GET /api/requests/commands`.
 *
 * Uma skill é de alguns agentes, não de todos, e quem escolhe o agente é o Roteador. Por isso o comando diz os agentes que o têm, a
 * tela mostra o ícone deles e o worker só entrega a mensagem a um deles, com a mesma função daqui (`agentCommands`).
 */
import { AGENT_FEATURES, APP_SKILL_NAMES, type AgentFeatureCover, type AgentFeatureId, enabledFeatures } from "./agent-features";
import { FALLBACK_ROLE, type AgentRole } from "./agent-runs/updates";
import { canUseSkill, type InstalledSkillDto } from "./agent-skills";
import type { PersonAgentDto, PersonAgentIcon } from "./person-agents";
import { isVaultKeyName } from "./vault";

/** O que a tela faz com um comando do app. */
export const APP_CHAT_COMMAND_IDS = [
  "task", "note", "search", "notifications", "settings", "new", "resume", "model", "direct", "leave", "theme", "projects", "providers",
  "connections", "agents", "computer", "vault", "repositories",
] as const;
export type AppChatCommandId = (typeof APP_CHAT_COMMAND_IDS)[number];

export interface AppChatCommand {
  id: AppChatCommandId;
  /** O nome, sem a barra. */
  slug: string;
  /** Outros nomes que levam a ele. */
  aliases: readonly string[];
  label: string;
  hint: string;
  /** É também um atalho da tela inicial do chat. */
  shortcut?: true;
  /** O texto depois dele serve para algo (o nome da tarefa, a busca, a primeira mensagem): completar deixa um espaço. */
  takesText?: true;
  /** Vai como mensagem, com o texto depois dele: quem o entende é o envio do chat (o modo modelo). */
  sends?: true;
  /** Abre um segundo passo na própria lista: os temas, os projetos da pessoa. */
  chooses?: "theme" | "project";
}

/** Na ordem da lista. */
export const APP_CHAT_COMMANDS: readonly AppChatCommand[] = [
  { id: "task", slug: "tarefa", aliases: ["task"], label: "Criar tarefa", hint: "Tipo, status, início e término", shortcut: true, takesText: true },
  { id: "note", slug: "nota", aliases: ["note"], label: "Criar nota", hint: "A primeira linha vira o título", shortcut: true, takesText: true },
  { id: "search", slug: "buscar", aliases: ["search"], label: "Pesquisar", hint: "Tarefas e artefatos", shortcut: true, takesText: true },
  { id: "notifications", slug: "notificacoes", aliases: ["notifications"], label: "Notificações", hint: "Avisos recentes e próximos", shortcut: true },
  { id: "settings", slug: "configuracoes", aliases: ["settings"], label: "Configurações", hint: "Tema e conta", shortcut: true },
  { id: "new", slug: "new", aliases: ["nova", "clear"], label: "Nova conversa", hint: "A atual continua em Execuções", takesText: true },
  { id: "resume", slug: "resume", aliases: ["execucoes", "conversas"], label: "Conversas anteriores", hint: "Abre Execuções para continuar uma delas" },
  { id: "model", slug: "model", aliases: [], label: "Escolher o modelo", hint: "Modelo e esforço desta conversa" },
  { id: "direct", slug: "modelo", aliases: ["claude", "openai", "openrouter"], label: "Falar direto com o modelo", hint: "Sem o Roteador e sem os agentes", sends: true, takesText: true },
  { id: "leave", slug: "app", aliases: ["assistente", "sair"], label: "Voltar ao assistente", hint: "Sai da conversa direta com o modelo", sends: true },
  { id: "theme", slug: "app_theme", aliases: ["tema", "theme"], label: "Tema do app", hint: "Claro, Escuro ou Preto", chooses: "theme" },
  { id: "projects", slug: "projects", aliases: ["projetos"], label: "Projetos", hint: "Escolha um para abrir", chooses: "project" },
  { id: "providers", slug: "providers", aliases: ["provedores"], label: "Provedores", hint: "Chaves e modelos de IA" },
  { id: "connections", slug: "connections", aliases: ["conexoes"], label: "Conexões", hint: "Contas ligadas para os agentes" },
  { id: "agents", slug: "agents", aliases: ["agentes", "skills"], label: "Agentes", hint: "O que cada um pode usar, e as skills" },
  { id: "computer", slug: "computer", aliases: ["computador"], label: "Computador", hint: "A tela em que o agente trabalha" },
  { id: "vault", slug: "vault", aliases: ["chaves"], label: "Vault", hint: "Chaves dos serviços que os agentes usam" },
  { id: "repositories", slug: "repositories", aliases: ["repositorios"], label: "Repositórios", hint: "Onde o agente trabalha sozinho" },
];

/** Os temas que `/app_theme` oferece, com os nomes que valem depois dele. */
export const CHAT_THEME_OPTIONS = [
  { value: "light", aliases: ["claro"], label: "Claro" },
  { value: "dark", aliases: ["escuro"], label: "Escuro" },
  { value: "black", aliases: ["preto"], label: "Preto" },
] as const;

export type PersonChatCommandSource = "chat" | "skill" | "mcp";

/** Um agente que tem o comando, para a tela pôr o ícone dele ao lado. */
export interface ChatCommandAgentDto {
  id: string;
  name: string;
  icon: PersonAgentIcon;
}

export interface PersonChatCommandDto {
  /** O nome, sem a barra. Único entre os comandos da pessoa e os do app. */
  name: string;
  aliases?: string[];
  source: PersonChatCommandSource;
  label: string;
  description: string;
  /** O que escrever depois do nome; vazio quando não se espera nada. */
  argumentHint: string;
  /** Os agentes que o têm: só um deles atende a mensagem. Vazio quando o comando não é de um agente. */
  agents: ChatCommandAgentDto[];
}

/** `GET /api/requests/commands`. */
export interface PersonChatCommandsDto {
  commands: PersonChatCommandDto[];
}

/** Os comandos que o servidor entende sem agente nenhum (`apps/worker/src/agents/chat-turn/commands.ts`). */
const SERVER_COMMANDS: readonly PersonChatCommandDto[] = [
  { name: "compact", source: "chat", label: "Resumir a conversa", description: "Libera espaço para continuar nela", argumentHint: "o que manter", agents: [] },
  { name: "email", aliases: ["gmail"], source: "chat", label: "Usar o Gmail", description: "Liga o Gmail nesta conversa, sem os agentes", argumentHint: "o que fazer", agents: [] },
];

/** A chave do vault sem a qual o `/email` não tem o que abrir. */
const EMAIL_KEY = "composio";

/** Um nome já usado por um comando não pode ser de outro: a mensagem não chegaria a ele. */
const RESERVED_NAMES: readonly string[] = [...APP_CHAT_COMMANDS, ...SERVER_COMMANDS.map(({ name, aliases }) => ({ slug: name, aliases: aliases ?? [] }))].flatMap(
  ({ slug, aliases }) => [slug, ...aliases],
);

/**
 * O que uma skill do app exige além de estar ligada, como o worker a monta (`mountRole`): um recurso, ou o computador (qualquer
 * recurso dele). Um teste do worker confere com o `SKILL.md` de cada uma.
 */
export const APP_SKILL_NEEDS: Readonly<Record<string, AgentFeatureId | "computer">> = {
  "agent-desktop": "computer.desktop",
  "diagnosing-bugs": "computer",
};

type CommandAgent = Pick<PersonAgentDto, "id" | "kind" | "name" | "icon" | "access" | "features" | "skills" | "model">;
type CommandSkill = Pick<InstalledSkillDto, "id" | "name" | "description" | "needsComputer">;

/** Um comando de skill ou de servidor MCP e quem o pode atender agora. */
export interface AgentCommand {
  name: string;
  source: "skill" | "mcp";
  /** O nome da skill, como `read_skill` a chama, ou o do servidor MCP. */
  target: string;
  label: string;
  description: string;
  /** Os agentes da pessoa que o têm, na ordem dela. */
  agents: ChatCommandAgentDto[];
  /** Nenhum agente dela o tem, mas a Conversa (que usa o app e a internet) sim. */
  conversation: boolean;
}

interface Reach {
  access: AgentRole;
  on: ReadonlySet<AgentFeatureId>;
}

const usesComputer = ({ on }: Reach): boolean => AGENT_FEATURES.some(({ id, group }) => group === "computer" && on.has(id));

function reachesAppSkill(reach: Reach, id: AgentFeatureId, skill: string): boolean {
  const need = APP_SKILL_NEEDS[skill];
  return reach.on.has(id) && (need === undefined || (need === "computer" ? usesComputer(reach) : reach.on.has(need)));
}

/** O agente que recebe pedidos e roda no Claude (local): usa as skills do próprio Claude Code, que o app não conhece, e não estas. */
export const runsOnLocalClaude = ({ kind, model }: Pick<PersonAgentDto, "kind" | "model">): boolean => kind === "receiver" && model?.provider === "claude_code";

/** O pedido vai ao Roteador e o agente roda no worker. */
const answersCommands = (agent: CommandAgent): boolean => agent.kind === "receiver" && !runsOnLocalClaude(agent);

/**
 * Todos os comandos de skill e de MCP, também os que ninguém pode atender (`isReachable`): quem digita um deles merece saber por quê.
 * Na ordem da ficha: as skills do app, os servidores MCP e as skills instaladas. A instalada com o nome de uma que o app ganhou depois
 * fica de fora: a execução monta a do app (`mountRole`).
 */
export function agentCommands(agents: readonly CommandAgent[], installed: readonly CommandSkill[]): AgentCommand[] {
  const answering = agents.filter(answersCommands).map((agent) => {
    const access = agent.access ?? "organizador";
    return { agent, reach: { access, on: new Set(enabledFeatures(access, agent.features)) } satisfies Reach };
  });
  const conversation: Reach = { access: FALLBACK_ROLE, on: new Set(enabledFeatures(FALLBACK_ROLE, null)) };
  const taken = new Set(RESERVED_NAMES);

  const command = (
    { source, target, label, description }: Pick<AgentCommand, "source" | "target" | "label" | "description">,
    has: (reach: Reach, agent?: CommandAgent) => boolean,
  ): AgentCommand => {
    // `/skill:nome`, como no pi, quando o nome já é de outro comando.
    const name = taken.has(target.toLowerCase()) ? `${source}:${target}` : target;
    taken.add(name.toLowerCase());
    const owners = answering.filter(({ agent, reach }) => has(reach, agent)).map(({ agent: { id, name: agentName, icon } }) => ({ id, name: agentName, icon }));
    return { name, source, target, label, description, agents: owners, conversation: owners.length === 0 && has(conversation) };
  };

  const specs: readonly { id: AgentFeatureId; label: string; hint: string; covers: AgentFeatureCover }[] = AGENT_FEATURES;
  return [
    ...specs.flatMap(({ id, label, hint, covers: { skill } }) =>
      skill ? [command({ source: "skill", target: skill, label, description: hint }, (reach) => reachesAppSkill(reach, id, skill))] : []),
    ...specs.flatMap(({ id, label, hint, covers: { mcpServer } }) =>
      mcpServer ? [command({ source: "mcp", target: mcpServer, label, description: hint }, (reach) => reach.on.has(id))] : []),
    ...installed.filter(({ name }) => !APP_SKILL_NAMES.includes(name)).map((skill) =>
      command({ source: "skill", target: skill.name, label: skill.name, description: skill.description }, (reach, agent) =>
        Boolean(agent?.skills.includes(skill.id)) && canUseSkill(reach.access, skill) && (!skill.needsComputer || usesComputer(reach)))),
  ];
}

export const isReachable = ({ agents, conversation }: Pick<AgentCommand, "agents" | "conversation">): boolean => agents.length > 0 || conversation;

/** O servidor MCP que pede chave só está ligado com ela no vault (no arquivo do worker, a chave tem o nome do servidor). */
const connected = ({ source, target }: AgentCommand, keys: ReadonlySet<string>): boolean => source !== "mcp" || !isVaultKeyName(target) || keys.has(target);

/** O que a lista mostra a esta pessoa: só o que ela pode usar agora. `keys` são os serviços com chave em vigor no vault. */
export function personChatCommands(agents: readonly CommandAgent[], installed: readonly CommandSkill[], keys: ReadonlySet<string>): PersonChatCommandDto[] {
  return [
    ...SERVER_COMMANDS.filter(({ name }) => name !== "email" || keys.has(EMAIL_KEY)),
    ...agentCommands(agents, installed)
      .filter((command) => isReachable(command) && connected(command, keys))
      .map(({ name, source, label, description, agents: owners }) => ({
        name, source, label, description, argumentHint: "o pedido", agents: owners,
      })),
  ];
}

/** O comando que abre a mensagem e o texto depois dele; `undefined` quando ela não começa por um dos dados. */
export function readAgentCommand(text: string, commands: readonly AgentCommand[]): { command: AgentCommand; argument: string } | undefined {
  const [, name = "", argument = ""] = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(text.trim()) ?? [];
  const command = commands.find((candidate) => candidate.name.toLowerCase() === name.toLowerCase());
  return command && { command, argument: argument.trim() };
}
