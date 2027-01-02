/**
 * As Skills do papel (TDD item 5): `apps/worker/skills/<nome>/SKILL.md`, versionadas com o worker.
 *
 * Portado de `@earendil-works/pi-coding-agent@1.9.1`, `dist/core/skills.js` (`validateName`, `validateDescription`, a regra de
 * descoberta), MIT, Copyright (c) Mario Zechner. Mudancas: so le `skills/<nome>/SKILL.md` (uma pasta, uma skill), recusa em vez de
 * emitir aviso (o worker e quem versiona as skills, entao uma invalida e erro de quem as escreveu) e nao segue link.
 *
 * Nao confundir com as skills do `AGENT_FILES_DIR` (ADR 0005), que o dono edita pelo app: estas nao mudam em tempo de execucao.
 */
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { MAX_SKILL_DESCRIPTION } from "@repo/contracts";
import { parseSkillFile, skillNameProblems } from "@repo/domain";
import { readSkillFile, SKILL_FILE, type SkillFolder } from "./read-skill";

/** Onde moram as skills: ao lado de `src` e de `dist` do worker, como `roles/` e `config/`, para o `tsx` e o worker compilado acharem o mesmo. */
export const SKILLS_DIR = resolve(__dirname, "../../../../skills");

/** A pasta que torna a skill "com codigo" (so um papel com `workspace` a recebe). */
const SCRIPTS_DIR = "scripts";

/** Uma skill como o agente a usa, venha da pasta do worker ou das que a pessoa instalou (ADR 0097). */
export interface Skill {
  name: string;
  description: string;
  /** Tem `scripts/`: so serve a um papel com o `workspace`. */
  hasScripts: boolean;
  /** So vale quando a pessoa a pede pelo nome (`disable-model-invocation`). */
  onlyWhenAsked: boolean;
  /** A ferramenta sem a qual a skill nao serve (`requires-tool`): sem ela no papel montado, a skill fica de fora. */
  requiresTool?: string;
  /** O corpo do `SKILL.md` ou, com `path`, um arquivo de apoio; nunca nada de fora da skill. */
  read(path?: string): Promise<string>;
}

/** Uma skill do app, com a pasta dela (absoluta). */
export interface AppSkill extends Skill, SkillFolder {}

export interface SkillCatalog {
  get(name: string): Skill | undefined;
  /** Todas, em ordem de nome. */
  list(): Skill[];
}

export interface AppSkillCatalog extends SkillCatalog {
  get(name: string): AppSkill | undefined;
  list(): AppSkill[];
}

export function createSkillCatalog<Entry extends Skill>(skills: readonly Entry[]): { get(name: string): Entry | undefined; list(): Entry[] } {
  const byName = new Map(skills.map((skill) => [skill.name, skill]));
  const sorted = [...skills].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { get: (name) => byName.get(name), list: () => [...sorted] };
}

function validateDescription(description: string): string[] {
  if (description === "") return ["description is required"];
  if (description.length > MAX_SKILL_DESCRIPTION) return [`description exceeds ${MAX_SKILL_DESCRIPTION} characters (${description.length})`];
  return [];
}

function loadSkill(root: string, folder: string): AppSkill {
  const dir = join(root, folder);
  const file = join(dir, SKILL_FILE);
  const parsed = parseSkillFile(readFileSync(file, "utf8"));
  if (!parsed) throw new Error(`The skill ${file} has no frontmatter (--- name / description ---)`);
  const { name, description, onlyWhenAsked, requiresTool } = parsed;
  const errors = [...skillNameProblems(name), ...validateDescription(description)];
  if (name !== "" && name !== folder) errors.push(`name "${name}" must be the name of its folder "${folder}"`);
  if (errors.length > 0) throw new Error(`The skill ${file} is invalid: ${errors.join("; ")}`);
  return {
    name,
    description,
    dir,
    hasScripts: existsSync(join(dir, SCRIPTS_DIR)),
    onlyWhenAsked,
    ...(requiresTool ? { requiresTool } : {}),
    read: (path) => readSkillFile({ name, dir }, path),
  };
}

/**
 * Le `skills/<nome>/SKILL.md` de cada pasta (uma pasta, uma skill; pasta sem `SKILL.md`, arquivo solto e link sao ignorados). Uma
 * skill invalida derruba a partida do worker, dizendo qual arquivo e o que falta: sem ela o papel nao tem o que listar.
 */
export function loadSkillCatalog(dir: string = SKILLS_DIR): AppSkillCatalog {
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
