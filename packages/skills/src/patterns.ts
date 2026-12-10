import { basename, normalize, relative } from "node:path";
import { posix } from "./util";

/**
 * Os padrões de `skills` de um settings do Pi, aplicados com a mesma semântica do
 * carregador de recursos do Pi (versão 1.8.0):
 *
 * 1. `!glob` remove o que casar (glob contra o caminho relativo à base, o nome do
 *    arquivo, o caminho absoluto e, para `SKILL.md`, o diretório da skill nos três
 *    formatos — inclusive o nome do diretório, que é o que faz `!beta` funcionar);
 * 2. `+path` re-adiciona por **comparação exata** de caminho (o nome do diretório
 *    sozinho não basta: `+skills/beta` sim, `+beta` não);
 * 3. `-path` remove por comparação exata de caminho, e vence tudo.
 *
 * Cada lista de padrões vale só para a fatia do seu escopo no Pi: aplicar
 * `.pi/settings.json` de projeto aqui é filtrar a fatia de `.agents/skills` deste
 * checkout, nunca o que vem de `~/.agents/skills`.
 */
export interface SkillPaths {
  /** Caminho absoluto do `SKILL.md`. */
  file: string;
  /** Caminho absoluto do diretório da skill. */
  directory: string;
}

export interface OverrideVerdict {
  enabled: boolean;
  /** O padrão que decidiu, já com o prefixo (`!`, `+` ou `-`). */
  pattern?: string;
}

export function isEnabledByOverrides(
  paths: SkillPaths,
  patterns: readonly string[],
  baseDir: string,
): OverrideVerdict {
  const overrides = patterns.filter(
    (pattern) =>
      pattern.startsWith("!") || pattern.startsWith("+") || pattern.startsWith("-"),
  );
  const excludes = overrides.filter((pattern) => pattern.startsWith("!"));
  const forceIncludes = overrides.filter((pattern) => pattern.startsWith("+"));
  const forceExcludes = overrides.filter((pattern) => pattern.startsWith("-"));

  let verdict: OverrideVerdict = { enabled: true, pattern: undefined };
  for (const pattern of excludes) {
    if (matchesAnyPattern(paths, pattern.slice(1), baseDir)) {
      verdict = { enabled: false, pattern };
    }
  }
  for (const pattern of forceIncludes) {
    if (matchesAnyExactPattern(paths, pattern.slice(1), baseDir)) {
      verdict = { enabled: true, pattern };
    }
  }
  for (const pattern of forceExcludes) {
    if (matchesAnyExactPattern(paths, pattern.slice(1), baseDir)) {
      verdict = { enabled: false, pattern };
    }
  }
  return verdict;
}

/** As representações do arquivo que um `!glob` pode casar, como no Pi. */
function matchesAnyPattern(paths: SkillPaths, pattern: string, baseDir: string): boolean {
  const file = posix(paths.file);
  const directory = posix(paths.directory);
  const candidates = [
    posix(relative(baseDir, paths.file)),
    basename(paths.file),
    file,
    posix(relative(baseDir, paths.directory)),
    basename(paths.directory),
    directory,
  ];
  const expression = globToRegExp(posix(normalize(pattern)));
  return candidates.some((candidate) => expression.test(candidate));
}

/** `+path`/`-path` comparam caminho exato: relativo ou absoluto, arquivo ou diretório. */
function matchesAnyExactPattern(paths: SkillPaths, pattern: string, baseDir: string): boolean {
  const normalized = normalizeExact(pattern);
  return [
    posix(relative(baseDir, paths.file)),
    posix(paths.file),
    posix(relative(baseDir, paths.directory)),
    posix(paths.directory),
  ].includes(normalized);
}

function normalizeExact(pattern: string): string {
  const withoutDotSlash = pattern.startsWith("./") ? pattern.slice(2) : pattern;
  return posix(normalize(withoutDotSlash));
}

/**
 * `minimatch` no subconjunto que os settings deste repositório usam: `**` cruza
 * diretórios, `*` e `?` não; classes como `[ab]` e `[a-z]` seguem o glob do Pi.
 */
export function globToRegExp(pattern: string): RegExp {
  let source = "";
  for (let index = 0; index < pattern.length; index += 1) {
    const character = pattern[index];
    if (character === "*") {
      if (pattern[index + 1] === "*") {
        source += ".*";
        index += 1;
      } else {
        source += "[^/]*";
      }
    } else if (character === "?") {
      source += "[^/]";
    } else if (character === "[") {
      const closing = pattern.indexOf("]", index + 1);
      if (closing > index + 1) {
        const content = pattern.slice(index + 1, closing);
        const negated = content.startsWith("!") || content.startsWith("^");
        const characters = (negated ? content.slice(1) : content)
          .replaceAll("\\", "\\\\")
          .replaceAll("[", "\\[");
        source += `[${negated ? "^" : ""}${characters}]`;
        index = closing;
      } else {
        source += "\\[";
      }
    } else {
      source += character.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${source}$`);
}
