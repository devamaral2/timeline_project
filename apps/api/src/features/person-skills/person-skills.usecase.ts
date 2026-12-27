import { APP_SKILL_NAMES, type AvailableSkillsDto, type InstalledSkillDto, type SkillErrorCode, type SkillInstallationDto, type SkillState } from "@repo/contracts";
import { installSkillInputSchema } from "@repo/contracts/schemas";
import { installPersonSkill, type PersonSkill, type PersonSkillStore, removePersonSkill, sameSkill, SkillError, SkillNotFoundError } from "@repo/domain";
import { BadRequestError, HttpError, NotFoundError } from "../../common/http-errors";
import { inFolder, mapLimited, MAX_FILE_BYTES, MAX_LISTED, readableSkill, readSkillFiles, type SkillFolder, skillFolders, type SkillRepository } from "./skill-folder";
import { parseSkillSource, repositoryPath } from "./skill-source";

/** O status de cada recusa; as demais sao entrada recusada. */
const STATUS: Partial<Record<SkillErrorCode, number>> = {
  skill_source_not_found: 404,
  skill_none_found: 404,
  skill_name_taken: 409,
  skill_limit_reached: 409,
  skill_github_busy: 429,
  skill_github_unavailable: 503,
};

/** O `SKILL.md` no GitHub, na versao lida: e o texto que a pessoa confere antes de instalar. */
const textUrl = (source: string, commit: string, path: string) =>
  `https://github.com/${source}/blob/${commit}/${inFolder(path, "SKILL.md").split("/").map(encodeURIComponent).join("/")}`;

const needsComputer = (files: Iterable<string>) => [...files].some((path) => path.startsWith("scripts/"));

export function installedSkillDto({ id, name, description, source, path, commit, onlyWhenAsked, needsComputer }: PersonSkill): InstalledSkillDto {
  return { id, name, description, source, url: textUrl(source, commit, path), onlyWhenAsked, needsComputer };
}

/**
 * As skills que a pessoa instala do GitHub (ADR 0096): so texto, de um repositorio publico, na versao que ela viu na lista. A API
 * busca e guarda; quem as entrega ao agente e o worker, sem voltar a rede.
 */
export class PersonSkillsUseCase {
  constructor(
    private readonly store: PersonSkillStore,
    private readonly repository: SkillRepository,
  ) {}

  /** O que da para instalar do endereco. */
  available(userId: string, address: unknown): Promise<AvailableSkillsDto> {
    return answer(async () => {
      const { repository: source, ref, path } = parseSkillSource(typeof address === "string" ? address : "");
      const commit = await this.repository.commit(source, ref);
      const tree = await this.repository.tree(source, commit, path);
      const folders = skillFolders(tree);
      if (folders.length === 0) throw new SkillError("skill_none_found");
      if (folders.length > MAX_LISTED) throw new SkillError("skill_repository_too_large");
      const small = folders.filter(({ file }) => file.size <= MAX_FILE_BYTES);
      if (small.length === 0) throw new SkillError("skill_too_large");
      const read = await mapLimited(small, async (folder) => ({ folder, skill: readableSkill(await this.repository.text(source, commit, folder.file.path)) }));
      const installed = await this.store.list(userId);
      const skills = read.flatMap(({ folder, skill }) => {
        if (!skill) return [];
        const { name, description, onlyWhenAsked } = skill;
        const scripts = tree.files.some((file) => file.path.startsWith(inFolder(folder.path, "scripts/")));
        return [{ path: folder.path, state: stateOf(name, source, folder, installed), name, description, url: textUrl(source, commit, folder.path), onlyWhenAsked, needsComputer: scripts }];
      });
      if (skills.length === 0) throw new SkillError("skill_invalid");
      return { source, commit, skills: skills.sort((left, right) => left.name.localeCompare(right.name)) };
    });
  }

  /** Instala, ou troca pela versao do `commit` a que ja estava. */
  install(userId: string, body: unknown): Promise<SkillInstallationDto> {
    const input = installSkillInputSchema.safeParse(body);
    if (!input.success) throw new BadRequestError('Envie "source", "commit" e "path".');
    return answer(async () => {
      const { commit } = input.data;
      const source = parseSkillSource(input.data.source).repository;
      const path = repositoryPath(input.data.path);
      const tree = await this.repository.tree(source, commit, path);
      const { files, skipped } = await readSkillFiles(tree, path, (file) => this.repository.text(source, commit, file));
      const skill = readableSkill(files["SKILL.md"]);
      if (!skill) throw new SkillError("skill_invalid");
      const { name, description, onlyWhenAsked } = skill;
      const saved = await installPersonSkill(this.store, userId, {
        name, description, source, path, commit, tree: tree.folders.get(path) ?? commit, onlyWhenAsked, needsComputer: needsComputer(Object.keys(files)), files,
      });
      return { skill: installedSkillDto(saved), skippedFiles: skipped };
    });
  }

  remove(userId: string, id: string): Promise<void> {
    return answer(() => removePersonSkill(this.store, userId, id));
  }
}

function stateOf(name: string, source: string, { path, tree }: SkillFolder, installed: readonly PersonSkill[]): SkillState {
  if (APP_SKILL_NAMES.includes(name)) return "app";
  const current = installed.find((skill) => sameSkill(skill, { source, path }));
  if (!current) return "new";
  return current.tree === tree ? "installed" : "update";
}

/** Os erros do dominio e do GitHub como a resposta os diz: o `code` e o que a tela traduz. */
async function answer<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof SkillNotFoundError) throw new NotFoundError(error.message);
    if (error instanceof SkillError) throw new HttpError(STATUS[error.code] ?? 400, error.message, { code: error.code });
    throw error;
  }
}
