import { ProjectValidationError } from "../errors/project.errors";

/** O tamanho maximo da descricao de um projeto, em caracteres, depois de tirar os espacos das pontas. */
export const MAX_PROJECT_DESCRIPTION_LENGTH = 2000;

/** A descricao como fica guardada: sem espacos nas pontas e com ate 2000 caracteres. Vazia apaga a que havia. */
export function normalizeProjectDescription(raw: unknown): string {
  if (typeof raw !== "string") throw new ProjectValidationError("Project description must be a string");
  const description = raw.trim();
  if ([...description].length > MAX_PROJECT_DESCRIPTION_LENGTH) {
    throw new ProjectValidationError(`Project description has at most ${MAX_PROJECT_DESCRIPTION_LENGTH} characters`);
  }
  return description;
}
