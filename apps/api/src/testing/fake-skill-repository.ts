import { createHash } from "node:crypto";
import { SkillError } from "@repo/domain";
import type { SkillRepository } from "../features/person-skills/skill-folder";

const sha = (text: string) => createHash("sha1").update(text).digest("hex");

/** Um GitHub de mentira: os arquivos de cada repositorio, pelo caminho. O `commit` muda quando algum texto muda. */
export function fakeSkillRepository(repositories: Record<string, Record<string, string>>): SkillRepository {
  const filesOf = (repository: string) => {
    const files = repositories[repository];
    if (!files) throw new SkillError("skill_source_not_found");
    return Object.entries(files);
  };
  return {
    commit: async (repository) => sha(JSON.stringify(filesOf(repository))),
    async tree(repository, _commit, path) {
      const files = filesOf(repository).filter(([file]) => path === "" || file.startsWith(`${path}/`));
      if (files.length === 0) throw new SkillError("skill_source_not_found");
      const folders = new Set([path, ...files.flatMap(([file]) => file.split("/").slice(0, -1).map((_, index, parts) => parts.slice(0, index + 1).join("/")))]);
      const inside = (folder: string) => files.filter(([file]) => folder === "" || file.startsWith(`${folder}/`));
      return {
        files: files.map(([file, text]) => ({ path: file, sha: sha(text), size: Buffer.byteLength(text) })),
        folders: new Map([...folders].map((folder) => [folder, sha(JSON.stringify(inside(folder)))])),
      };
    },
    text: async (repository, _commit, path) => Object.fromEntries(filesOf(repository))[path],
  };
}
