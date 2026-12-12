import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { isMissingFile } from "./util";
import { stripYamlComment } from "./yaml-lite";

/** O diretório canônico das skills do repositório (ver AGENTS.md, seção "Skills"). */
export const SKILLS_DIRECTORY = ".agents/skills";
export const SKILL_FILE = "SKILL.md";
export const METADATA_FILE = "agents/openai.yaml";
const FRONTMATTER_BOUNDARY = "---";

export interface SkillEntry {
  /** Nome do diretório da skill em `.agents/skills`. */
  name: string;
  /** Arquivo do repositório que define a skill, sempre relativo ao diretório atual. */
  origin: string;
  /** `sha256:` do conteúdo de `SKILL.md`, ou `null` quando o arquivo não existe. */
  hash: string | null;
  valid: boolean;
  problems: SkillProblem[];
}

export type SkillProblem =
  | "skill-md-missing"
  | "frontmatter-missing"
  | "frontmatter-malformed"
  | "name-mismatch"
  | "metadata-missing";

export function readInventory(cwd: string): SkillEntry[] {
  const skillsDirectory = join(cwd, SKILLS_DIRECTORY);
  let directories: string[];
  try {
    directories = readdirSync(skillsDirectory, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
      .map((entry) => entry.name)
      .sort();
  } catch (error) {
    if (!isMissingFile(error)) {
      throw error;
    }
    throw new Error(
      `Não encontrei ${SKILLS_DIRECTORY} em ${cwd}; rode o comando na raiz do repositório`,
    );
  }

  return directories.map((name) => readSkillEntry(cwd, SKILLS_DIRECTORY, name));
}

/** Lê uma skill descoberta num diretório canônico ou de provider. */
export function readSkillEntry(cwd: string, directory: string, name: string): SkillEntry {
  const origin = `${directory}/${name}/${SKILL_FILE}`;
  let content: string;
  try {
    content = readFileSync(join(cwd, origin), "utf8");
  } catch (error) {
    if (!isMissingFile(error)) {
      throw error;
    }
    return { name, origin, hash: null, valid: false, problems: ["skill-md-missing"] };
  }

  const problems: SkillProblem[] = [];
  const frontmatter = readFrontmatter(content);
  if (frontmatter.ok) {
    if (frontmatter.properties.name !== name) {
      problems.push("name-mismatch");
    }
  } else {
    problems.push(frontmatter.problem);
  }
  if (!existsSync(join(cwd, directory, name, METADATA_FILE))) {
    problems.push("metadata-missing");
  }

  return {
    name,
    origin,
    hash: hashOf(content),
    valid: problems.length === 0,
    problems,
  };
}

function hashOf(content: string): string {
  return `sha256:${createHash("sha256").update(content).digest("hex")}`;
}

/**
 * Os nomes de skill descobertos num diretório de provider (`.claude/skills`,
 * `.pi/skills`): diretórios e links, sem dotfiles. Vazio quando o diretório não existe.
 * É a definição compartilhada de "o que um provider enxerga aqui", usada pelo `context`,
 * pelo `sync` e pelo `doctor`.
 */
export function discoveredSkillNames(directory: string): string[] {
  try {
    return readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
      .map((entry) => entry.name)
      .filter((name) => !name.startsWith("."))
      .sort();
  } catch (error) {
    if (isMissingFile(error)) {
      return [];
    }
    throw error;
  }
}

/** Se o caminho existe e leva ao mesmo lugar que o canônico (links resolvidos). */
export function pointsTo(candidate: string, canonical: string): boolean {
  try {
    return realpathSync(candidate) === realpathSync(canonical);
  } catch {
    return false;
  }
}

/**
 * As chaves simples do frontmatter YAML (`name:`, `description:`, ...), que é o
 * bastante para validar a skill sem carregar um parser de YAML inteiro.
 */
type Frontmatter =
  | { ok: true; properties: Record<string, string> }
  | { ok: false; problem: "frontmatter-missing" | "frontmatter-malformed" };

function readFrontmatter(content: string): Frontmatter {
  const lines = content.split("\n");
  if (lines[0]?.trim() !== FRONTMATTER_BOUNDARY) {
    return { ok: false, problem: "frontmatter-missing" };
  }
  const end = lines.findIndex(
    (line, index) => index > 0 && line.trim() === FRONTMATTER_BOUNDARY,
  );
  if (end === -1) {
    return { ok: false, problem: "frontmatter-malformed" };
  }

  const properties: Record<string, string> = {};
  for (const line of lines.slice(1, end)) {
    const match = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (match) {
      properties[match[1]] = unquote(stripYamlComment(match[2]).trim());
    }
  }

  // `name` e `description` são o que todo provider exige para carregar a skill.
  if (!properties.name || !properties.description) {
    return { ok: false, problem: "frontmatter-malformed" };
  }
  return { ok: true, properties };
}

function unquote(value: string): string {
  const quoted = /^["'](.*)["']$/.exec(value);
  return quoted ? quoted[1] : value;
}
