import { lstat, readFile, realpath } from "node:fs/promises";
import { isAbsolute, join, sep } from "node:path";
import { parseSkillFile, type SkillFiles } from "@repo/domain";

/** O arquivo que define a skill. */
export const SKILL_FILE = "SKILL.md";

/** A skill numa pasta do worker. */
export interface SkillFolder {
  name: string;
  /** O que `read_skill` nunca deixa o modelo ultrapassar. */
  dir: string;
}

/** O maior arquivo que `read_skill` entrega: o conteudo vai inteiro ao contexto do modelo. */
export const MAX_SKILL_FILE_BYTES = 100 * 1024;

class SkillPathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SkillPathError";
  }
}

const outside = (path: string) => new SkillPathError(`The path "${path}" is outside the skill folder; pass a path relative to it, like references/guide.md`);

/** O caminho pedido, em partes: relativo, sem `..` (nem com `\`), sem byte nulo. `.` e vazio saem. */
function segmentsOf(path: string): string[] {
  if (path.includes("\0")) throw new SkillPathError("The path is invalid (it has a null byte)");
  if (isAbsolute(path) || /^[A-Za-z]:/.test(path) || path.startsWith("\\")) throw outside(path);
  const segments = path.split(/[\\/]+/).filter((segment) => segment !== "" && segment !== ".");
  if (segments.includes("..")) throw outside(path);
  return segments;
}

/** O arquivo pedido, dentro da skill; sem caminho, o `SKILL.md`, de que so sai o corpo. */
function requested(path: string | undefined): { segments: string[]; textOf(text: string): string } {
  const wanted = path?.trim() ?? "";
  if (wanted === "") return { segments: [SKILL_FILE], textOf: (text) => parseSkillFile(text)?.body ?? text };
  const segments = segmentsOf(wanted);
  if (segments.length === 0) throw new SkillPathError(`The path "${path}" is not a file of the skill`);
  // Pedido pelo nome, o `SKILL.md` inteiro, como esta no arquivo.
  return { segments, textOf: (text) => text };
}

const notFound = (skill: string, path: string) => new SkillPathError(`The file "${path}" was not found in the skill "${skill}"`);

/** O mesmo que `readSkillFile`, para a skill instalada: os textos vem do `app.db`, e nenhum caminho chega ao disco. */
export function readInstalledFile(skill: { name: string; files: SkillFiles }, path?: string): string {
  const { segments, textOf } = requested(path);
  const shown = segments.join("/");
  if (!Object.hasOwn(skill.files, shown)) throw notFound(skill.name, shown);
  return textOf(skill.files[shown] as string);
}

/**
 * `read_skill(name, path?)` depois de achada a skill: o corpo do `SKILL.md` (sem o frontmatter) ou um arquivo de apoio.
 *
 * O confinamento e o de `packages/agent-files`, mais duro: o caminho nao pode ser absoluto nem ter `..`, e nenhuma parte dele
 * (arquivo ou pasta) pode ser um link, nem um que aponte para dentro da propria pasta (`lstat`). Depois disso, o `realpath` do
 * arquivo ainda precisa cair dentro do `realpath` da pasta da skill: a pasta em si pode estar atras de um link (um volume montado).
 */
export async function readSkillFile(skill: SkillFolder, path?: string): Promise<string> {
  const { segments, textOf } = requested(path);
  const shown = segments.join("/");

  let current = skill.dir;
  for (const segment of segments) {
    current = join(current, segment);
    const info = await lstat(current).catch((error: NodeJS.ErrnoException) => {
      throw error.code === "ENOENT" || error.code === "ENOTDIR" ? notFound(skill.name, shown) : error;
    });
    if (info.isSymbolicLink()) throw new SkillPathError(`The path "${shown}" goes through a symlink; links are never followed`);
  }
  const info = await lstat(current);
  if (!info.isFile()) throw new SkillPathError(`The path "${shown}" is not a file`);
  if (info.size > MAX_SKILL_FILE_BYTES) throw new SkillPathError(`The file "${shown}" is larger than ${MAX_SKILL_FILE_BYTES} bytes`);

  const base = await realpath(skill.dir);
  const real = await realpath(current);
  if (real !== base && !real.startsWith(base + sep)) throw outside(shown);

  return textOf(await readFile(real, "utf8"));
}
