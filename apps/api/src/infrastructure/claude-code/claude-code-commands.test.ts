import { expect, test } from "vitest";
import { offeredCommands } from "./claude-code-commands";

test("oferece os comandos do anuncio na ordem dele, sem os nativos de terminal, os internos e os repetidos", () => {
  const offered = offeredCommands([
    { name: "context", description: " Visualize current context usage ", argumentHint: "", builtin: true },
    { name: "login", description: "Sign in", argumentHint: "", builtin: true },
    { name: "model", description: "Set the model", argumentHint: "[model]", builtin: true },
    { name: "__internal", description: "", argumentHint: "", builtin: true },
    { name: "cost", description: "Show the cost", argumentHint: "", aliases: ["usage", "cost"], builtin: true },
    { name: "review", description: "Review a pull request", argumentHint: " [pr] " },
    { name: "review", description: "Outro review", argumentHint: "" },
    // Um comando do usuario com o nome de um nativo escondido continua: e dele, nao do terminal.
    { name: "doctor", description: "Meu doctor", argumentHint: "" },
  ]);
  expect(offered).toEqual([
    { name: "context", description: "Visualize current context usage", argumentHint: "", source: "builtin" },
    { name: "cost", description: "Show the cost", argumentHint: "", aliases: ["usage"], source: "builtin" },
    { name: "review", description: "Review a pull request", argumentHint: "[pr]", source: "custom" },
    { name: "doctor", description: "Meu doctor", argumentHint: "", source: "custom" },
  ]);
});
