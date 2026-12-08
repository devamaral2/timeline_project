import type { ClaudeCommandDto } from "@repo/contracts";


/** O que a barra "/" do chat abre: os formularios de criar e a pesquisa. */
export type HubCommandId = "task" | "note" | "search" | "notifications" | "settings";

export interface HubCommand {
  id: HubCommandId;
  slug: string;
  label: string;
  hint: string;
}

export const HUB_COMMANDS: readonly HubCommand[] = [
  // Um só atalho cria a tarefa, com status ou sem.
  { id: "task", slug: "tarefa", label: "Criar tarefa", hint: "Tipo, status, início e término" },
  { id: "note", slug: "nota", label: "Criar nota", hint: "A primeira linha vira o título" },
  { id: "search", slug: "buscar", label: "Pesquisar", hint: "Tarefas e artefatos" },
  { id: "notifications", slug: "notificacoes", label: "Notificações", hint: "Avisos recentes e próximos" },
  { id: "settings", slug: "configuracoes", label: "Configurações", hint: "Tema e conta" },
];

const fold = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("pt-BR");

export interface CommandQuery {
  /** Os comandos que ainda casam com o que foi digitado depois da barra. */
  matches: HubCommand[];
  /** O texto depois do comando (`/tarefa comprar pão` → `comprar pão`). */
  argument: string;
}

/**
 * Le o campo do chat como comando quando ele comeca com "/". Sem barra, ou com
 * um comando que nao existe, devolve `null` e o texto segue para a IA.
 */
export function parseCommand(input: string): CommandQuery | null {
  if (!input.startsWith("/")) return null;
  const [, token = "", rest = ""] = /^\/(\S*)\s*([\s\S]*)$/.exec(input) ?? [];
  const typed = fold(token);
  const hasArgument = /^\/\S*\s/.test(input);
  const matches = HUB_COMMANDS.filter((command) =>
    hasArgument
      ? command.slug === typed
      : command.slug.startsWith(typed) || fold(command.label).split(" ").some((word) => word.startsWith(typed)),
  );
  return matches.length > 0 ? { matches, argument: rest.trim() } : null;
}

/**
 * Os nomes que a barra do proprio app atende (os comandos de modo de `chat-mode-command.ts` e os do hub): um comando
 * do Claude Code com um deles nunca aparece, porque a mensagem nao chegaria a ele.
 */
const APP_SLUGS = new Set([
  "hermes", "modelo", "model", "claude", "openai", "openrouter", "app", "assistente", "sair",
  ...HUB_COMMANDS.map((command) => command.slug),
]);

/**
 * Os comandos `/` do Claude Code da assinatura (ADR 0037) que casam com o nome sendo digitado: pelo comeco do nome,
 * de um apelido ou da parte depois do `:` de um comando de plugin. O que bate inteiro vem primeiro. Com um argumento
 * ja digitado (`/review 12`) a lista some e o texto vai como mensagem.
 */
export function parseClaudeCommand(input: string, commands: readonly ClaudeCommandDto[]): ClaudeCommandDto[] {
  if (!input.startsWith("/") || /^\/\S*\s/.test(input)) return [];
  const typed = input.slice(1).toLocaleLowerCase("en");
  const names = (command: ClaudeCommandDto) => [command.name, ...(command.aliases ?? [])].map((name) => name.toLocaleLowerCase("en"));
  const matches = commands.filter((command) => {
    if (APP_SLUGS.has(command.name.toLocaleLowerCase("en"))) return false;
    return names(command).some((name) => name.startsWith(typed) || name.split(":").slice(1).some((part) => part.startsWith(typed)));
  });
  const exact = (command: ClaudeCommandDto) => names(command).includes(typed);
  return [...matches.filter(exact), ...matches.filter((command) => !exact(command))];
}

/** O nome digitado (sem a barra) e o do comando, ou um apelido dele: Enter manda a mensagem em vez de completar. */
export function isWholeClaudeCommand(input: string, command: ClaudeCommandDto): boolean {
  const typed = input.trim().slice(1).toLocaleLowerCase("en");
  return [command.name, ...(command.aliases ?? [])].some((name) => name.toLocaleLowerCase("en") === typed);
}

const STOP_SPEECH = /^(pode |por favor )?(para|parar|pare|chega|encerrar|encerra|cancelar|cancela|stop)( de (ouvir|escutar))?( por favor)?$/;

/** A fala que pede para o chat parar de escutar ("para", "pode parar", "chega"): nao vai para a IA. */
export function isStopSpeech(transcript: string): boolean {
  return STOP_SPEECH.test(fold(transcript).replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim());
}
