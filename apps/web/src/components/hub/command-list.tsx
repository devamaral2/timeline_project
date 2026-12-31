import { type AppChatCommand, type AppChatCommandId, CHAT_THEME_OPTIONS, type ChatCommandAgentDto, type PersonChatCommandDto, type ProjectDto } from "@repo/contracts";
import {
  Bell, BookOpen, Bot, CalendarDays, Check, FileText, FolderClosed, GitBranch, History, type LucideIcon, MessageCircle, MessageSquarePlus, Monitor, Palette, Plug, Search, Server, Settings,
  SlidersHorizontal, Sparkles, Terminal, Undo2, Vault,
} from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { AgentIcon } from "@/components/marks/agent-icon";
import { ProjectMark } from "@/components/projects/project-line";
import styles from "@/components/shell/shell.module.css";
import { themeOf } from "@/components/shell/theme-choice";
import type { AccountList } from "@/lib/agent-chat/person-commands";
import { commandGroup, type CommandItem, commandOwnersText } from "./hub-commands";

export const COMMAND_ICONS: Record<AppChatCommandId, LucideIcon> = {
  task: CalendarDays,
  note: FileText,
  search: Search,
  notifications: Bell,
  settings: Settings,
  new: MessageSquarePlus,
  resume: History,
  model: SlidersHorizontal,
  direct: MessageCircle,
  leave: Undo2,
  theme: Palette,
  projects: FolderClosed,
  providers: Sparkles,
  connections: Plug,
  agents: Bot,
  computer: Monitor,
  vault: Vault,
  repositories: GitBranch,
};

const PERSON_ICONS: Record<PersonChatCommandDto["source"], LucideIcon> = { chat: MessageCircle, skill: BookOpen, mcp: Server };

/** Quantos ícones de agente cabem na linha; os demais viram "+2". */
const MAX_ICONS = 3;

/** Os agentes que têm o comando: é um deles que vai atender. Com um só, o ícone dele basta para saber quem. */
function CommandAgents({ agents }: { agents: readonly ChatCommandAgentDto[] }) {
  const text = commandOwnersText(agents);
  if (!text) return null;
  const rest = agents.length - MAX_ICONS;
  return (
    <span className={styles.chatCommandAgents} role="img" aria-label={text} title={text}>
      {agents.slice(0, MAX_ICONS).map((agent) => <AgentIcon key={agent.id} icon={agent.icon} size={18} />)}
      {rest > 0 ? <i>+{rest}</i> : null}
    </span>
  );
}

/** Quem vai atender o comando que já está no campo, enquanto o pedido é escrito. */
export function CommandOwners({ command }: { command: PersonChatCommandDto }) {
  const text = commandOwnersText(command.agents);
  if (!text) return null;
  return (
    <p className={styles.chatCommandOwners}>
      {command.agents.slice(0, MAX_ICONS).map((agent) => <AgentIcon key={agent.id} icon={agent.icon} size={16} />)}
      <span>{text}</span>
    </p>
  );
}

/** O que a linha escreve: o ícone, o nome, a explicação e o que vai na ponta direita. */
function rowOf(item: CommandItem, projects: readonly ProjectDto[]): { icon: ReactNode; title: string; hint?: string; end?: ReactNode; typed?: boolean } {
  if (item.kind === "app") {
    const Icon = COMMAND_ICONS[item.command.id];
    return { icon: <Icon aria-hidden />, title: item.command.label, hint: item.command.hint, end: <code>/{item.command.slug}</code> };
  }
  if (item.kind === "option") {
    const Icon = COMMAND_ICONS[item.command.id];
    const project = item.command.chooses === "project" ? projects.find(({ id }) => id === item.option.value) : undefined;
    const current = item.command.chooses === "theme" && themeOf(document.documentElement) === item.option.value;
    return {
      icon: project ? <ProjectMark project={project} size={20} /> : <Icon aria-hidden />,
      title: item.option.label,
      end: current ? <Check role="img" aria-label="Em uso" /> : undefined,
    };
  }
  if (item.kind === "claude") {
    const { name, description, argumentHint } = item.command;
    return { icon: <Terminal aria-hidden />, title: `/${name}`, hint: description, end: argumentHint ? <code>{argumentHint}</code> : undefined, typed: true };
  }
  const { name, source, label, description, argumentHint, agents } = item.command;
  const Icon = PERSON_ICONS[source];
  const hint = label === name ? description : [label, description].filter(Boolean).join(" · ");
  return { icon: <Icon aria-hidden />, title: `/${name}`, hint, end: agents.length > 0 ? <CommandAgents agents={agents} /> : argumentHint ? <code>{argumentHint}</code> : undefined, typed: true };
}

interface CommandListProps {
  id: string;
  items: readonly CommandItem[];
  highlighted: CommandItem | undefined;
  /** O comando cujas escolhas a lista mostra (`/projects `): sem nenhuma, ela diz por que. */
  choosing: AppChatCommand | undefined;
  /** Os projetos da pessoa, para o `/projects`. */
  projects: AccountList<ProjectDto>;
  onChoose: (item: CommandItem) => void;
}

const PROJECTS_TEXTS: Record<AccountList<ProjectDto>["status"], string> = {
  loading: "Carregando os projetos…",
  ready: "Nenhum projeto com esse nome.",
  failed: "Não deu para carregar os projetos.",
};

const NO_THEME_TEXT = `Nenhum tema com esse nome: ${CHAT_THEME_OPTIONS.map(({ label }) => label).join(", ")}.`;

/** A lista da barra "/" do chat. O título de cada grupo só aparece quando há mais de um. */
export function CommandList({ id, items, highlighted, choosing, projects, onChoose }: CommandListProps) {
  const grouped = new Set(items.map(commandGroup)).size > 1;
  return (
    <ul className={styles.chatCommands} id={id} aria-label="Comandos">
      {items.length === 0 ? <li className={styles.chatCommandNote} role="status">{choosing?.chooses === "theme" ? NO_THEME_TEXT : PROJECTS_TEXTS[projects.status]}</li> : null}
      {items.map((item, index) => {
        const { icon, title, hint, end, typed } = rowOf(item, projects.items);
        const group = commandGroup(item);
        const previous = items[index - 1];
        return (
          <Fragment key={item.key}>
            {grouped && (!previous || commandGroup(previous) !== group) ? <li className={styles.chatCommandGroup}>{group}</li> : null}
            <li>
              <button type="button" id={`${id}-${item.key}`} aria-current={item === highlighted ? "true" : undefined} data-typed={typed || undefined} onClick={() => onChoose(item)}>
                {icon}
                <span className={styles.chatCommandText}>
                  <strong>{title}</strong>
                  {hint ? <small>{hint}</small> : null}
                </span>
                {end}
              </button>
            </li>
          </Fragment>
        );
      })}
    </ul>
  );
}
