import { expect, test } from "vitest";
import type { ClaudeCommandDto } from "@repo/contracts";
import { isStopSpeech, isWholeClaudeCommand, parseClaudeCommand, parseCommand } from "./hub-commands";

test("a slash alone offers every command; the typed prefix narrows them", () => {
  expect(parseCommand("/")?.matches.map((command) => command.slug)).toEqual(["tarefa", "nota", "buscar", "notificacoes", "configuracoes"]);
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
  { name: "hermes", description: "", argumentHint: "", source: "custom" },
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
  expect(names("/hermes")).toEqual([]);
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
