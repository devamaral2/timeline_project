import { githubRepositoryFrom } from "@repo/contracts/external-writes";
import { ProjectValidationError } from "../errors/project.errors";

/** O repositorio como fica guardado, `dono/nome` em minusculas, a partir do que a pessoa escreveu ou colou. */
export function normalizeProjectRepository(raw: unknown): string {
  const repository = typeof raw === "string" ? githubRepositoryFrom(raw) : undefined;
  if (!repository) throw new ProjectValidationError("Project repository must be owner/name on GitHub");
  return repository;
}
