import { expect, test } from "vitest";
import { APP_CHAT_COMMANDS, type ClaudeCommandDto } from "@repo/contracts";
import { chatCommandsFixture } from "@/test/fake-api/requests";
import {
  appCommandsFor, commandGroup, type CommandItem, commandItems, commandOwnersText, completedCommand, HUB_SHORTCUTS, isStopSpeech, isWholeClaudeCommand, parseClaudeCommand, parseCommand,
  personCommandOf, personCommandsFor,
} from "./hub-commands";

test("a slash alone offers every command; the typed prefix narrows them", () => {
  expect(parseCommand("/")?.matches).toEqual(APP_CHAT_COMMANDS);
  expect(HUB_SHORTCUTS.map((command) => command.slug)).toEqual(["tarefa", "nota", "buscar", "notificacoes", "configuracoes"]);
  expect(parseCommand("/tar")?.matches.map((command) => command.slug)).toEqual(["tarefa"]);
  expect(parseCommand("/pesq")?.matches.map((command) => command.slug)).toEqual(["buscar"]);
});

test("the task shortcut opens the creation form, with or without a name", () => {
  expect(parseCommand("/tarefa")?.matches.map((command) => command.id)).toEqual(["task"]);
  expect(parseCommand("/tarefa comprar pão")).toEqual({
    matches: [expect.objectContaining({ id: "task" })],
    argument: "comprar pão",
  });
});

test("the text after a known command is its argument", () => {
  expect(parseCommand("/nota  ideias para a proposta ")).toEqual({
    matches: [expect.objectContaining({ id: "note" })],
    argument: "ideias para a proposta",
  });
});

test("text without a slash, or an unknown command, is not a command", () => {
  expect(parseCommand("crie uma tarefa")).toBeNull();
  expect(parseCommand("/tar amanhã")).toBeNull();
  expect(parseCommand("/xyz")).toBeNull();
});

test("recognizes the spoken request to stop listening", () => {
  for (const phrase of ["para", "Para.", "pode parar", "parar de ouvir", "Chega!", "stop"]) expect(isStopSpeech(phrase)).toBe(true);
  for (const phrase of ["para amanhã", "o que tenho para hoje", "parar o treino de quinta"]) expect(isStopSpeech(phrase)).toBe(false);
});

const claude: ClaudeCommandDto[] = [
  { name: "compact", description: "", argumentHint: "<instructions>", source: "builtin" },
  { name: "context", description: "", argumentHint: "", source: "builtin" },
  { name: "cost", description: "", argumentHint: "", aliases: ["usage"], source: "builtin" },
  { name: "engineering:code-review", description: "", argumentHint: "", source: "custom" },
  // Um comando com o nome de um da barra do app nunca aparece: a mensagem nao chegaria a ele.
  { name: "tarefa", description: "", argumentHint: "", source: "custom" },
];
const names = (input: string) => parseClaudeCommand(input, claude).map((command) => command.name);

test("Claude Code commands match by name, alias or plugin part, whole name first, never an app command", () => {
  expect(names("/")).toEqual(["compact", "context", "cost", "engineering:code-review"]);
  expect(names("/co")).toEqual(["compact", "context", "cost", "engineering:code-review"]);
  expect(names("/con")).toEqual(["context"]);
  expect(names("/usa")).toEqual(["cost"]);
  expect(names("/code")).toEqual(["engineering:code-review"]);
  expect(names("/cost")).toEqual(["cost"]);
  expect(names("/tarefa")).toEqual([]);
});

test("a Claude Code command with an argument already typed, or text without a slash, opens no list", () => {
  expect(names("/compact keep the plan")).toEqual([]);
  expect(names("/context ")).toEqual([]);
  expect(names("compact")).toEqual([]);
});

test("the whole name or an alias sends; a prefix completes", () => {
  const cost = claude[2] as ClaudeCommandDto;
  expect(isWholeClaudeCommand("/cost", cost)).toBe(true);
  expect(isWholeClaudeCommand("/usage", cost)).toBe(true);
  expect(isWholeClaudeCommand("/co", cost)).toBe(false);
});

const person = chatCommandsFixture();
const sources = { app: appCommandsFor({ signedIn: true, modelMode: false }), person, claude: [], projects: [{ id: "p1", name: "Diário" }, { id: "p2", name: "Braid" }] };
/** O que se lê na lista: o nome de cada linha. */
const nameOf = (item: CommandItem) => (item.kind === "option" ? item.option.label : item.kind === "app" ? item.command.slug : item.command.name);
const shown = (input: string) => commandItems(input, sources).map(nameOf);

test("an alias, in any case or accent, leads to the command, and the whole name comes before the ones that only start with it", () => {
  expect(parseCommand("/provedores")?.matches.map((command) => command.id)).toEqual(["providers"]);
  expect(parseCommand("/Conexões")?.matches.map((command) => command.id)).toEqual(["connections"]);
  expect(parseCommand("/model")?.matches.map((command) => command.id).slice(0, 2)).toEqual(["model", "direct"]);
  expect(parseCommand("/provedores agora")?.matches.map((command) => command.id)).toEqual(["providers"]);
});

test("the list groups the commands of the app, of the conversation, of the skills and of the MCP servers", () => {
  expect([...new Set(commandItems("/", sources).map(commandGroup))]).toEqual(["App", "Conversa", "Skills", "MCPs"]);
  expect(shown("/res")).toEqual(["resume", "compact", "research"]);
  // O nome inteiro de uma skill sobe o grupo dela: o Enter vale por ele.
  expect(shown("/research")).toEqual(["research"]);
  expect(shown("/tdd escreva um teste")).toEqual([]);
});

test("only who reads the next message decides the commands of the person that are offered", () => {
  const names = (reader: Parameters<typeof personCommandsFor>[1]) => personCommandsFor(person, reader).map((command) => command.name);
  expect(names("agents")).toEqual(["compact", "tdd", "research", "context7"]);
  expect(names("model")).toEqual(["compact"]);
  expect(names("claude")).toEqual([]);
  expect(names("local")).toEqual([]);
});

test("the way back to the assistant is only offered in the model mode, and the app areas only to who is signed in", () => {
  const ids = (options: Parameters<typeof appCommandsFor>[0]) => appCommandsFor(options).map((command) => command.id);
  expect(ids({ signedIn: true, modelMode: false })).toEqual(expect.arrayContaining(["direct", "providers", "projects"]));
  expect(ids({ signedIn: true, modelMode: false })).not.toContain("leave");
  expect(ids({ signedIn: true, modelMode: true })).toContain("leave");
  expect(ids({ signedIn: true, modelMode: true })).not.toContain("direct");
  expect(ids({ signedIn: false, modelMode: false })).toEqual(["task", "note", "search", "notifications", "settings", "direct", "theme"]);
});

test("the whole name of a command that is off in this conversation is not taken by a word of another one's label", () => {
  const inModelMode = appCommandsFor({ signedIn: true, modelMode: true });
  expect(parseCommand("/modelo", inModelMode)).toBeNull();
  expect(parseCommand("/model", inModelMode)?.matches.map((command) => command.id)).toEqual(["model"]);
  // O começo de outro nome continua completando.
  expect(parseCommand("/app", appCommandsFor({ signedIn: true, modelMode: false }))?.matches.map((command) => command.id)).toEqual(["theme"]);
});

test("a command that chooses lists its options after the space, narrowed by what is typed", () => {
  expect(shown("/app_theme")).toEqual(["app_theme"]);
  expect(shown("/app_theme ")).toEqual(["Claro", "Escuro", "Preto"]);
  expect(shown("/tema dark")).toEqual(["Escuro"]);
  // O que não existe não vira outro: nem o tema, nem o projeto.
  expect(shown("/tema azul")).toEqual([]);
  expect(shown("/projects ")).toEqual(["Diário", "Braid"]);
  expect(shown("/projetos diario")).toEqual(["Diário"]);
  expect(shown("/projects nenhum")).toEqual([]);
});

test("completing leaves a space only when there is something to write after the command", () => {
  const completed = (input: string) => commandItems(input, sources).slice(0, 1).map(completedCommand)[0];
  expect(completed("/prov")).toBe("/providers");
  expect(completed("/tar")).toBe("/tarefa ");
  expect(completed("/app_t")).toBe("/app_theme ");
  expect(completed("/td")).toBe("/tdd ");
  expect(completed("/projects bra")).toBe("/projects Braid");
});

test("the agents that have the command are named while its request is written", () => {
  const owners = (input: string) => commandOwnersText(personCommandOf(input, person)?.agents ?? []);
  expect(owners("/tdd escreva um teste")).toBe("Vai para Programador");
  // O servidor ignora o espaço antes da barra: a tela também.
  expect(owners(" /tdd escreva um teste")).toBe("Vai para Programador");
  expect(owners("/research o pi")).toBe("Vai para um destes: Programador ou Pesquisador");
  expect(owners("/compact")).toBe("");
  expect(owners("/xyz")).toBe("");
});
