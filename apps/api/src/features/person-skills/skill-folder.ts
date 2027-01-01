import { MAX_SKILL_DESCRIPTION } from "@repo/contracts";
import { MAX_SKILL_FILE_BYTES, parseSkillFile, SkillError, type SkillFile, type SkillFiles, skillNameProblems } from "@repo/domain";

const SKILL_FILE = "SKILL.md";
const MAX_FILES = 150;
const MAX_TOTAL_BYTES = 600 * 1024;
/** Quantas skills se listam de um endereco: cada uma e uma leitura no GitHub. */
export const MAX_LISTED = 100;

/** Um arquivo do repositorio, pelo caminho desde a raiz dele. Links e submodulos nao aparecem aqui. */
export interface RepositoryFile {
  path: string;
  sha: string;
  size: number;
}

export interface RepositoryTree {
  files: readonly RepositoryFile[];
  /** O sha de cada pasta: muda se, e so se, algo dentro dela muda. */
  folders: ReadonlyMap<string, string>;
}

/** De onde as skills vem. As falhas chegam como `SkillError`. */
export interface SkillRepository {
  /** O commit do ramo, da tag ou do ramo principal. */
  commit(repository: string, ref: string | undefined): Promise<string>;
  /** Tudo o que ha na pasta, em qualquer profundidade. */
  tree(repository: string, commit: string, path: string): Promise<RepositoryTree>;
  /** `undefined` quando o arquivo nao e texto. */
  text(repository: string, commit: string, path: string): Promise<string | undefined>;
}

export interface SkillFolder {
  path: string;
  file: RepositoryFile;
  /** A versao do que ha na pasta. */
  tree: string;
}

const within = (folder: string, path: string) => folder === "" || path.startsWith(`${folder}/`);
export const inFolder = (folder: string, path: string) => (folder === "" ? path : `${folder}/${path}`);

/** As pastas com um `SKILL.md`. A copia identica (muito repositorio repete as suas em `.claude/skills`) sai, e fica a da pasta visivel. */
export function skillFolders(tree: RepositoryTree): SkillFolder[] {
  const hidden = (path: string) => /(?:^|\/)\./.test(path);
  const found = tree.files
    .filter((file) => file.path === SKILL_FILE || file.path.endsWith(`/${SKILL_FILE}`))
    .map((file) => ({ path: file.path.slice(0, -SKILL_FILE.length).replace(/\/$/, ""), file }))
    .sort((left, right) => Number(hidden(left.path)) - Number(hidden(right.path)) || (left.path < right.path ? -1 : 1));
  const seen = new Set<string>();
  return found.flatMap(({ path, file }) => {
    if (seen.has(file.sha)) return [];
    seen.add(file.sha);
    return [{ path, file, tree: tree.folders.get(path) ?? file.sha }];
  });
}

/** O cabecalho da skill quando ele serve; `undefined` quando falta nome ou descricao. */
export function readableSkill(text: string | undefined): SkillFile | undefined {
  const skill = text === undefined ? undefined : parseSkillFile(text);
  if (!skill || skill.description === "" || skillNameProblems(skill.name).length > 0) return undefined;
  return { ...skill, description: skill.description.slice(0, MAX_SKILL_DESCRIPTION) };
}

/** Os arquivos da skill, sem os de outra skill que more dentro da pasta dela. */
export function filesOf(tree: RepositoryTree, folder: string): RepositoryFile[] {
  const nested = tree.files.filter((file) => file.path.endsWith(`/${SKILL_FILE}`)).map((file) => file.path.slice(0, -SKILL_FILE.length - 1)).filter((path) => path !== folder && within(folder, path));
  return tree.files.filter((file) => within(folder, file.path) && !nested.some((path) => within(path, file.path)));
}

/** So serve a quem tem o computador: tem `scripts/` (ainda que nenhum arquivo dali possa ser guardado) ou avisa que precisa de programas. */
export const needsComputer = (tree: RepositoryTree, folder: string, skill: SkillFile): boolean =>
  skill.needsPrograms || filesOf(tree, folder).some((file) => file.path.startsWith(inFolder(folder, "scripts/")));

/** Le os textos da skill. O que nao e texto ou e grande demais fica de fora e e contado; o `SKILL.md` nao pode ficar. */
export async function readSkillFiles(tree: RepositoryTree, folder: string, read: (path: string) => Promise<string | undefined>): Promise<{ files: SkillFiles; skipped: number }> {
  const all = filesOf(tree, folder);
  const main = all.find((file) => file.path === inFolder(folder, SKILL_FILE));
  if (!main) throw new SkillError("skill_none_found");
  const small = all.filter((file) => file.size <= MAX_SKILL_FILE_BYTES);
  if (!small.includes(main) || small.length > MAX_FILES || small.reduce((total, file) => total + file.size, 0) > MAX_TOTAL_BYTES) throw new SkillError("skill_too_large");
  const texts = await mapLimited(small, async (file) => [file.path.slice(folder === "" ? 0 : folder.length + 1), await read(file.path)] as const);
  const files = Object.fromEntries(texts.filter((entry): entry is readonly [string, string] => entry[1] !== undefined));
  return { files, skipped: all.length - Object.keys(files).length };
}

/** Uma leitura por item, oito de cada vez, com a resposta na ordem dos itens. */
export async function mapLimited<Item, Result>(items: readonly Item[], run: (item: Item) => Promise<Result>): Promise<Result[]> {
  const results: Result[] = [];
  let next = 0;
  const work = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await run(items[index] as Item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(8, items.length) }, work));
  return results;
}
