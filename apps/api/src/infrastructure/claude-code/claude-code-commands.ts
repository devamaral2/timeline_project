import type { ClaudeCommandDto } from "@repo/contracts";

/** Um comando como o Claude Code o anuncia (`SlashCommand` do Agent SDK). */
export interface AnnouncedCommand {
  name: string;
  description: string;
  argumentHint: string;
  aliases?: string[];
  builtin?: boolean;
}

/**
 * Os comandos nativos que so fazem sentido na tela do terminal do Claude Code, ou que o app ja faz de outro jeito: nunca
 * sao oferecidos. A primeira linha e a lista do desktop (`apps/desktop/src/claudecommands.cpp`, `terminalOnly`); o
 * resto e o que o app troca por coisa sua (`/model`, `/effort` e `/fast` sao o seletor; `/clear` e "Nova conversa") ou o
 * que abre um painel interativo que a conversa do app nao mostra.
 */
const HIDDEN_BUILTINS = new Set([
  "doctor", "send-to-project", "color", "focus", "reload-plugins", "help", "resume", "login", "logout", "config",
  "settings", "permissions", "allowed-tools", "ide", "vim", "terminal-setup", "theme", "statusline", "status", "exit",
  "quit", "bug", "feedback", "keybindings", "hooks", "agents", "plugin", "output-style", "rewind", "memory", "mobile", "tui",
  "clear", "model", "effort", "fast", "rename", "heapdump", "mcp", "import", "autocompact", "auto-mode-setup", "advisor",
  "workflow-launch-exec", "design-consent", "design-revoke", "extra-usage", "usage-credits", "ultrareview",
  "remote-control", "add-dir", "export", "copy", "upgrade", "install-github-app", "privacy-settings", "release-notes",
  "sandbox",
]);

/**
 * Os comandos que a conversa do app oferece: os do anuncio, na ordem dele, menos os escondidos (os nativos da lista
 * acima e os internos, com `__`), um por nome. Um comando do usuario, do projeto ou de um plugin com o nome de um
 * nativo escondido continua.
 */
export function offeredCommands(announced: readonly AnnouncedCommand[]): ClaudeCommandDto[] {
  const seen = new Set<string>();
  const offered: ClaudeCommandDto[] = [];
  for (const command of announced) {
    const name = command.name.trim();
    if (!name || name.startsWith("__") || seen.has(name)) continue;
    if (command.builtin && HIDDEN_BUILTINS.has(name)) continue;
    seen.add(name);
    const aliases = (command.aliases ?? []).filter((alias) => alias && alias !== name);
    offered.push({
      name,
      description: command.description.trim(),
      argumentHint: command.argumentHint.trim(),
      ...(aliases.length > 0 ? { aliases } : {}),
      source: command.builtin ? "builtin" : "custom",
    });
  }
  return offered;
}
