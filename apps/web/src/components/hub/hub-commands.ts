import {
  APP_CHAT_COMMANDS, type AppChatCommand, CHAT_THEME_OPTIONS, type ChatCommandAgentDto, type ClaudeCommandDto, type PersonChatCommandDto,
} from "@repo/contracts";

/** Os comandos do app que tambem sao botoes da tela inicial do chat. */
export const HUB_SHORTCUTS = APP_CHAT_COMMANDS.filter((command) => command.shortcut);

const fold = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("pt-BR");
const namesOf = (command: { slug: string; aliases: readonly string[] }) => [command.slug, ...command.aliases];

/** O nome digitado depois da barra e, quando ja ha um espaco, o texto depois dele; `null` sem a barra. O espaco antes dela nao conta: o servidor tambem o ignora. */
function typedCommand(input: string): { name: string; argument: string | undefined } | null {
  const [, name, space, rest = ""] = /^\/(\S*)(\s?)([\s\S]*)$/.exec(input.trimStart()) ?? [];
  return name === undefined ? null : { name: fold(name), argument: space ? rest.trim() : undefined };
}

/** Quanto o digitado casa: 0 o nome inteiro, 1 o comeco dele, 2 o comeco de uma parte do nome ou de uma palavra do rotulo; `null` se nada. */
function rankOf(typed: string, names: readonly string[], label: string): 0 | 1 | 2 | null {
  const folded = names.map(fold);
  if (folded.includes(typed)) return 0;
  if (folded.some((name) => name.startsWith(typed))) return 1;
  const words = [...folded.flatMap((name) => name.split(/[:_-]/).slice(1)), ...fold(label).split(" ")];
  return words.some((word) => word.startsWith(typed)) ? 2 : null;
}

/** Os que casam, o nome inteiro primeiro, depois os que comecam pelo digitado; no empate, a ordem da lista. */
function ranked<Command>(commands: readonly Command[], rank: (command: Command) => 0 | 1 | 2 | null): Command[] {
  const found = commands.map((command) => ({ command, rank: rank(command) }));
  return ([0, 1, 2] as const).flatMap((wanted) => found.filter((entry) => entry.rank === wanted).map((entry) => entry.command));
}

export interface CommandQuery {
  /** Os comandos que ainda casam com o que foi digitado depois da barra. */
  matches: AppChatCommand[];
  /** O texto depois do comando (`/tarefa comprar pão` → `comprar pão`). */
  argument: string;
}

/**
 * Le o campo do chat como comando do app quando ele comeca com "/". Sem barra, ou com um comando que nao existe, devolve `null` e o
 * texto segue para a IA.
 */
export function parseCommand(input: string, commands: readonly AppChatCommand[] = APP_CHAT_COMMANDS): CommandQuery | null {
  const typed = typedCommand(input);
  if (!typed) return null;
  const whole = (command: AppChatCommand) => namesOf(command).includes(typed.name);
  // O nome inteiro de um comando que nao vale nesta conversa (`/modelo` no modo modelo) segue para o envio do chat: a palavra de um
  // rotulo ("Escolher o modelo") nao o toma. O comeco de outro nome, sim: `/app` ainda completa `/app_theme`.
  const unavailable = !commands.some(whole) && APP_CHAT_COMMANDS.some(whole);
  const matches = typed.argument === undefined
    ? ranked(commands, (command) => rankOf(typed.name, namesOf(command), unavailable ? "" : command.label))
    : commands.filter(whole);
  return matches.length > 0 ? { matches, argument: typed.argument ?? "" } : null;
}

/** Quem recebe a proxima mensagem: os agentes (pelo Roteador), um modelo, o Claude Code da assinatura ou um modelo do computador. */
export type CommandReader = "agents" | "model" | "claude" | "local";

/** Os comandos do app nesta conversa: voltar ao assistente so existe no modo modelo, e abrir uma area do app pede uma conta. */
export function appCommandsFor({ signedIn, modelMode }: { signedIn: boolean; modelMode: boolean }): AppChatCommand[] {
  return APP_CHAT_COMMANDS.filter(({ id, shortcut }) => (id === "leave" ? modelMode : id === "direct" ? !modelMode : signedIn || shortcut || id === "theme"));
}

/**
 * Os comandos da pessoa que [reader] entende. As skills e os servidores MCP sao dos agentes; os da conversa (`/compact`) valem
 * tambem com um modelo, e o Claude Code e o modelo do computador tem os deles.
 */
export function personCommandsFor(commands: readonly PersonChatCommandDto[], reader: CommandReader): PersonChatCommandDto[] {
  return commands.filter(({ source }) => reader === "agents" || (reader === "model" && source === "chat"));
}

/** Os que casam com o nome sendo digitado; com um texto ja depois dele a lista some e a mensagem vai como esta. */
function parsePersonCommand(input: string, commands: readonly PersonChatCommandDto[]): PersonChatCommandDto[] {
  const typed = typedCommand(input);
  if (!typed || typed.argument !== undefined) return [];
  return ranked(commands, ({ name, aliases = [], label }) => rankOf(typed.name, [name, ...aliases], label));
}

/** O comando da pessoa que abre a mensagem ja com o nome inteiro: e dele que o campo mostra quem vai atender. */
export function personCommandOf(input: string, commands: readonly PersonChatCommandDto[]): PersonChatCommandDto | undefined {
  const typed = typedCommand(input);
  return typed ? commands.find(({ name, aliases = [] }) => [name, ...aliases].some((candidate) => fold(candidate) === typed.name)) : undefined;
}

/** "Vai para Programador", ou para um de varios; vazio quando o comando nao e de um agente. */
export function commandOwnersText(agents: readonly ChatCommandAgentDto[]): string {
  const names = agents.map((agent) => agent.name);
  if (names.length < 2) return names.length === 0 ? "" : `Vai para ${names[0]}`;
  return `Vai para um destes: ${names.slice(0, -1).join(", ")} ou ${names[names.length - 1]}`;
}

/**
 * Os nomes que a barra do proprio app atende: um comando do Claude Code com um deles nunca aparece, porque a mensagem nao chegaria a
 * ele. Os da pessoa ficam de fora: com o Claude Code quem os atende e ele (`/compact`).
 */
const APP_SLUGS = new Set(APP_CHAT_COMMANDS.flatMap(namesOf));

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

/** Uma escolha do segundo passo de um comando: um tema ou um projeto da pessoa. */
export interface CommandOption {
  value: string;
  label: string;
  aliases?: readonly string[];
}

/** As escolhas de um comando com o texto ja digitado depois dele. O que nao existe nao vira outro: a lista fica vazia e diz por que. */
function commandOptions({ chooses }: AppChatCommand, argument: string, projects: readonly { id: string; name: string }[]): CommandOption[] {
  const options: readonly CommandOption[] = chooses === "theme" ? CHAT_THEME_OPTIONS : projects.map(({ id, name }) => ({ value: id, label: name }));
  return ranked(options, ({ value, label, aliases = [] }) => rankOf(fold(argument), chooses === "theme" ? [value, label, ...aliases] : [label], label));
}

/** Uma linha da lista da barra "/". */
export type CommandItem =
  | { kind: "app"; key: string; command: AppChatCommand }
  | { kind: "option"; key: string; command: AppChatCommand; option: CommandOption }
  | { kind: "person"; key: string; command: PersonChatCommandDto }
  | { kind: "claude"; key: string; command: ClaudeCommandDto };

export interface CommandSources {
  app: readonly AppChatCommand[];
  person: readonly PersonChatCommandDto[];
  claude: readonly ClaudeCommandDto[];
  projects: readonly { id: string; name: string }[];
}

const PERSON_GROUPS: Record<PersonChatCommandDto["source"], string> = { chat: "Conversa", skill: "Skills", mcp: "MCPs" };

/** O titulo do grupo de uma linha. */
export function commandGroup(item: CommandItem): string {
  if (item.kind === "person") return PERSON_GROUPS[item.command.source];
  return item.kind === "claude" ? "Claude Code" : item.kind === "option" ? item.command.label : "App";
}

/** O comando com escolhas que ja esta inteiro no campo (`/app_theme `): a lista mostra as escolhas dele. */
export function choosingCommand(input: string, app: readonly AppChatCommand[]): AppChatCommand | undefined {
  const typed = typedCommand(input);
  return typed?.argument === undefined ? undefined : app.find((command) => command.chooses && namesOf(command).includes(typed.name));
}

/**
 * As linhas da lista para o que esta no campo, por grupo: os do app, os da conversa, as skills, os servidores MCP e os do Claude Code. O
 * grupo do comando digitado inteiro sobe para o topo, para o Enter valer por ele.
 */
export function commandItems(input: string, { app, person, claude, projects }: CommandSources): CommandItem[] {
  const choosing = choosingCommand(input, app);
  if (choosing) {
    return commandOptions(choosing, parseCommand(input, app)?.argument ?? "", projects).map((option) => ({ kind: "option", key: `${choosing.id}-${option.value}`, command: choosing, option }));
  }
  const persons = parsePersonCommand(input, person);
  const groups: CommandItem[][] = [
    (parseCommand(input, app)?.matches ?? []).map((command) => ({ kind: "app", key: command.id, command })),
    ...(["chat", "skill", "mcp"] as const).map((source) => persons.filter((command) => command.source === source).map((command): CommandItem => ({ kind: "person", key: `person-${command.name}`, command }))),
    parseClaudeCommand(input, claude).map((command) => ({ kind: "claude", key: `claude-${command.name}`, command })),
  ];
  const whole = (group: CommandItem[]) => group[0] !== undefined && isWholeCommand(input, group[0]);
  return [...groups.filter(whole), ...groups.filter((group) => !whole(group))].flat();
}

/** O nome digitado (sem a barra) e o da linha, ou um apelido dela: Enter manda a mensagem em vez de completar. */
export function isWholeCommand(input: string, item: CommandItem): boolean {
  if (item.kind === "claude") return isWholeClaudeCommand(input, item.command);
  if (item.kind === "option") return false;
  const names = item.kind === "app" ? namesOf(item.command) : [item.command.name, ...(item.command.aliases ?? [])];
  return names.some((name) => fold(name) === typedCommand(input.trim())?.name);
}

/** O nome digitado (sem a barra) e o do comando, ou um apelido dele. */
export function isWholeClaudeCommand(input: string, command: ClaudeCommandDto): boolean {
  const typed = input.trim().slice(1).toLocaleLowerCase("en");
  return [command.name, ...(command.aliases ?? [])].some((name) => name.toLocaleLowerCase("en") === typed);
}

/** O campo com a linha completada: um espaco no fim quando ainda se escreve algo depois do comando. */
export function completedCommand(item: CommandItem): string {
  if (item.kind === "option") return `/${item.command.slug} ${item.option.label}`;
  if (item.kind === "app") return `/${item.command.slug}${item.command.takesText || item.command.chooses ? " " : ""}`;
  return `/${item.command.name} `;
}

const STOP_SPEECH = /^(pode |por favor )?(para|parar|pare|chega|encerrar|encerra|cancelar|cancela|stop)( de (ouvir|escutar))?( por favor)?$/;

/** A fala que pede para o chat parar de escutar ("para", "pode parar", "chega"): nao vai para a IA. */
export function isStopSpeech(transcript: string): boolean {
  return STOP_SPEECH.test(fold(transcript).replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim());
}
