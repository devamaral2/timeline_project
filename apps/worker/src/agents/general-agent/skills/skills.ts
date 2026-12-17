/**
 * As Skills do papel (TDD item 5): `apps/worker/skills/<nome>/SKILL.md`, versionadas com o worker.
 *
 * Portado de `@earendil-works/pi-coding-agent@1.9.1`, `dist/core/skills.js` (`validateName`, `validateDescription`, a regra de
 * descoberta), MIT, Copyright (c) Mario Zechner. Mudancas: so le `skills/<nome>/SKILL.md` (uma pasta, uma skill), recusa em vez de
 * emitir aviso (o servico e quem versiona as skills, entao uma invalida e erro de quem as escreveu), nao segue link, e o
 * frontmatter e lido a mao (so `name` e `description`).
 *
 * Nao confundir com as skills do `AGENT_FILES_DIR` (ADR 0005), que o dono edita pelo app: estas nao mudam em tempo de execucao.
 */
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

/** Onde moram as skills: ao lado de `src` e de `dist` do worker, como `roles/` e `config/`, para o `tsx` e o worker compilado acharem o mesmo. */
export const SKILLS_DIR = resolve(__dirname, "../../../../skills");

/** O arquivo que define a skill, e a pasta que a torna "com codigo" (so um papel com `workspace` a recebe). */
export const SKILL_FILE = "SKILL.md";
export const SCRIPTS_DIR = "scripts";

const MAX_NAME_LENGTH = 64;
const MAX_DESCRIPTION_LENGTH = 1024;

export interface Skill {
  name: string;
  description: string;
  /** A pasta da skill (absoluta): o que `read_skill` nunca deixa o modelo ultrapassar. */
  dir: string;
  /** Tem `scripts/`: so um papel que exige o `workspace` pode listar a skill. */
  hasScripts: boolean;
}

export interface SkillCatalog {
  get(name: string): Skill | undefined;
  /** Todas, em ordem de nome. */
  list(): Skill[];
}

export function createSkillCatalog(skills: readonly Skill[]): SkillCatalog {
  const byName = new Map(skills.map((skill) => [skill.name, skill]));
  const sorted = [...skills].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { get: (name) => byName.get(name), list: () => [...sorted] };
}

function validateName(name: string): string[] {
  const errors: string[] = [];
  if (name.length > MAX_NAME_LENGTH) errors.push(`name exceeds ${MAX_NAME_LENGTH} characters (${name.length})`);
  if (!/^[a-z0-9-]+$/.test(name)) errors.push("name contains invalid characters (must be lowercase a-z, 0-9, hyphens only)");
  if (name.startsWith("-") || name.endsWith("-")) errors.push("name must not start or end with a hyphen");
  if (name.includes("--")) errors.push("name must not contain consecutive hyphens");
  return errors;
}

function validateDescription(description: string): string[] {
  if (description.trim() === "") return ["description is required"];
  if (description.length > MAX_DESCRIPTION_LENGTH) return [`description exceeds ${MAX_DESCRIPTION_LENGTH} characters (${description.length})`];
  return [];
}

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/** Separa o cabecalho `---` do corpo. Sem cabecalho, `undefined`. */
export function splitFrontmatter(text: string): { fields: Record<string, string>; body: string } | undefined {
  const match = FRONTMATTER.exec(text);
  if (!match) return undefined;
  const fields: Record<string, string> = {};
  for (const line of (match[1] ?? "").split(/\r?\n/)) {
    const pair = /^([A-Za-z][\w-]*)\s*:\s*(.*)$/.exec(line);
    if (pair) fields[pair[1] as string] = (pair[2] as string).trim().replace(/^(["'])([\s\S]*)\1$/, "$2");
  }
  return { fields, body: text.slice(match[0].length).replace(/^\s*\r?\n/, "") };
}

function loadSkill(root: string, folder: string): Skill {
  const file = join(root, folder, SKILL_FILE);
  const parsed = splitFrontmatter(readFileSync(file, "utf8"));
  if (!parsed) throw new Error(`The skill ${file} has no frontmatter (--- name / description ---)`);
  const name = parsed.fields.name ?? "";
  const description = parsed.fields.description ?? "";
  const errors = [...(name === "" ? ["name is required"] : validateName(name)), ...validateDescription(description)];
  if (name !== "" && name !== folder) errors.push(`name "${name}" must be the name of its folder "${folder}"`);
  if (errors.length > 0) throw new Error(`The skill ${file} is invalid: ${errors.join("; ")}`);
  return { name, description, dir: join(root, folder), hasScripts: existsSync(join(root, folder, SCRIPTS_DIR)) };
}

/**
 * Le `skills/<nome>/SKILL.md` de cada pasta (uma pasta, uma skill; pasta sem `SKILL.md`, arquivo solto e link sao ignorados). Uma
 * skill invalida derruba a partida do servico, dizendo qual arquivo e o que falta: sem ela o papel nao tem o que listar.
 */
export function loadSkillCatalog(dir: string = SKILLS_DIR): SkillCatalog {
  const root = resolve(dir);
  let entries: string[];
  try {
    entries = readdirSync(root);
  } catch (error) {
    throw new Error(`The skills folder is missing: ${root}`, { cause: error });
  }
  const skills = entries
    .filter((entry) => !entry.startsWith(".") && lstatSync(join(root, entry)).isDirectory() && existsSync(join(root, entry, SKILL_FILE)))
    .map((entry) => loadSkill(root, entry));
  return createSkillCatalog(skills);
}
