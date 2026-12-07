import { ProjectValidationError } from "../errors/project.errors";

/** O glifo pedido: o id de um do catalogo (conferido na gravacao) ou `null` para voltar ao automatico. */
export function normalizeProjectGlyph(raw: unknown): string | null {
  return catalogChoice(raw, "Invalid project glyph");
}

/** A cor pedida: o id de uma do catalogo (conferido na gravacao) ou `null` para voltar ao automatico. */
export function normalizeProjectColor(raw: unknown): string | null {
  return catalogChoice(raw, "Invalid project color");
}

function catalogChoice(raw: unknown, refusal: string): string | null {
  if (raw === null || typeof raw === "string") return raw;
  throw new ProjectValidationError(refusal);
}
