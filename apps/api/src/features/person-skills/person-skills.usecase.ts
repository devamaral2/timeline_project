import {
  AGENT_MAIN_FILE, APP_SKILL_NAMES, appSkillOf, type AvailableSkillsDto, type InstalledSkillDto, isCreatedSkill, type ReadableFilesDto, SKILL_MAIN_FILE,
  type SkillErrorCode, type SkillInstallationDto, type SkillState,
} from "@repo/contracts";
import { type AgentRole, ROLES } from "@repo/contracts/agent-runs";
import { installSkillInputSchema, skillTextInputSchema } from "@repo/contracts/schemas";
import {
  createPersonSkill, installPersonSkill, MAX_SKILL_FILE_BYTES, type PersonSkill, type PersonSkillStore, removePersonSkill, sameSkill, SkillError, type SkillFiles,
  SkillNotFoundError, updatePersonSkill, writtenSkill,
} from "@repo/domain";
import { refuseSensitiveData } from "../../api-core/requests/sensitive-data";
import { BadRequestError, HttpError, NotFoundError } from "../../common/http-errors";
import { inFolder, mapLimited, MAX_LISTED, needsComputer, readableSkill, readSkillFiles, type SkillFolder, skillFolders, type SkillRepository } from "./skill-folder";
import { parseSkillSource, repositoryPath } from "./skill-source";

/** O status de cada recusa; as demais sao entrada recusada. */
const STATUS: Partial<Record<SkillErrorCode, number>> = {
  skill_source_not_found: 404,
  skill_none_found: 404,
  skill_name_taken: 409,
  skill_limit_reached: 409,
  skill_not_editable: 409,
  skill_github_busy: 429,
  skill_github_unavailable: 503,
};

/** Os textos que vem com o app e que o agente segue: as skills e as instrucoes de cada papel. */
export interface AppAgentFiles {
  skill(name: string): Promise<SkillFiles>;
  role(name: AgentRole): Promise<SkillFiles>;
}

/** O arquivo principal primeiro, e os de apoio em ordem de caminho. */
function readableFiles(files: SkillFiles, main: string): ReadableFilesDto {
  const paths = Object.keys(files).sort((left, right) => Number(right === main) - Number(left === main) || (left < right ? -1 : 1));
  return { files: paths.map((path) => ({ path, content: files[path] as string })) };
}

/** O `SKILL.md` no GitHub, na versao lida: e o texto que a pessoa confere antes de instalar. */
const textUrl = (source: string, commit: string, path: string) =>
  `https://github.com/${source}/blob/${commit}/${inFolder(path, "SKILL.md").split("/").map(encodeURIComponent).join("/")}`;

export function installedSkillDto({ id, name, description, source, path, commit, onlyWhenAsked, needsComputer }: PersonSkill): InstalledSkillDto {
  return { id, name, description, source, url: isCreatedSkill({ source }) ? "" : textUrl(source, commit, path), onlyWhenAsked, needsComputer };
}

/** O texto que a pessoa mandou, ja no formato de uma skill. Como todo texto dela que vai a um modelo, passa antes pelo sanitizador. */
function writtenBy(body: unknown): ReturnType<typeof writtenSkill> {
  const input = skillTextInputSchema.safeParse(body);
  if (!input.success) throw new BadRequestError('Envie "name", "description" e "instructions".');
  const skill = writtenSkill(input.data);
  refuseSensitiveData(skill.name, skill.description, skill.files[SKILL_MAIN_FILE] ?? "");
  return skill;
}

/**
 * As skills da pessoa: as que ela instala do GitHub (ADR 0097), so texto, de um repositorio publico, na versao que ela viu na lista, e
 * as que ela escreve (ADR 0110). A API busca ou recebe e guarda; quem as entrega ao agente e o worker, sem voltar a rede.
 */
export class PersonSkillsUseCase {
  constructor(
    private readonly store: PersonSkillStore,
    private readonly repository: SkillRepository,
    private readonly app: AppAgentFiles,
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
      const small = folders.filter(({ file }) => file.size <= MAX_SKILL_FILE_BYTES);
      if (small.length === 0) throw new SkillError("skill_too_large");
      const read = await mapLimited(small, async (folder) => ({ folder, skill: readableSkill(await this.repository.text(source, commit, folder.file.path)) }));
      const installed = await this.store.list(userId);
      const skills = read.flatMap(({ folder, skill }) => {
        if (!skill) return [];
        const { name, description, onlyWhenAsked } = skill;
        return [{ path: folder.path, state: stateOf(name, source, folder, installed), name, description, url: textUrl(source, commit, folder.path), onlyWhenAsked, needsComputer: needsComputer(tree, folder.path, skill) }];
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
        name, description, source, path, commit, tree: tree.folders.get(path) ?? commit, onlyWhenAsked, needsComputer: needsComputer(tree, path, skill), files,
      });
      return { skill: installedSkillDto(saved), skippedFiles: skipped };
    });
  }

  /** Guarda a que a pessoa escreveu, como mais uma. */
  create(userId: string, body: unknown): Promise<InstalledSkillDto> {
    return answer(async () => installedSkillDto(await createPersonSkill(this.store, userId, writtenBy(body))));
  }

  /** Troca o texto de uma que a pessoa escreveu; a do GitHub so muda por outra versao. */
  update(userId: string, id: string, body: unknown): Promise<InstalledSkillDto> {
    return answer(async () => installedSkillDto(await updatePersonSkill(this.store, userId, id, writtenBy(body))));
  }

  remove(userId: string, id: string): Promise<void> {
    return answer(() => removePersonSkill(this.store, userId, id));
  }

  /** Os arquivos de uma skill: pelo id do recurso, a do app; pelo id da instalada ou criada, a que e desta pessoa. */
  files(userId: string, id: string): Promise<ReadableFilesDto> {
    return answer(async () => {
      const appSkill = appSkillOf(id);
      const files = appSkill ? await this.app.skill(appSkill) : (await this.store.read(userId, [id]))[0]?.files;
      if (!files) throw new SkillNotFoundError();
      return readableFiles(files, SKILL_MAIN_FILE);
    });
  }

  /** As instrucoes que o app da a todo agente com este acesso. */
  async roleFiles(role: string): Promise<ReadableFilesDto> {
    const known = ROLES.find((name) => name === role);
    if (!known) throw new NotFoundError("Acesso não encontrado.");
    return readableFiles(await this.app.role(known), AGENT_MAIN_FILE);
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
