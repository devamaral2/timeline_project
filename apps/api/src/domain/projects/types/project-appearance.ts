import { ProjectValidationError } from "../errors/project.errors";

/** O glifo pedido: o id de um do catalogo (conferido na gravacao) ou `null` para voltar ao automatico. */
export function normalizeProjectGlyph(raw: unknown): string | null {
  if (raw === null || typeof raw === "string") return raw;
  throw new ProjectValidationError("Invalid project glyph");
}

/** A cor pedida: o id de uma do catalogo (conferido na gravacao) ou `null` para voltar ao automatico. */
export function normalizeProjectColor(raw: unknown): string | null {
  if (raw === null || typeof raw === "string") return raw;
  throw new ProjectValidationError("Invalid project color");
}
