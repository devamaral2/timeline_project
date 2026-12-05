import { PROJECT_COLORS, PROJECT_GLYPHS, type ProjectColor, type ProjectGlyph } from "../../sets";
import { ProjectValidationError } from "../errors/project.errors";

/** Normaliza o glifo do projeto: aceita um dos glifos predefinidos ou `null` para voltar ao automatico. */
export function normalizeProjectGlyph(raw: unknown): ProjectGlyph | null {
  if (raw === null) return null;
  if (typeof raw === "string" && (PROJECT_GLYPHS as readonly string[]).includes(raw)) {
    return raw as ProjectGlyph;
  }
  throw new ProjectValidationError("Invalid project glyph");
}

/** Normaliza a cor do projeto: aceita uma das 8 predefinidas ou `null` para voltar ao automatico. */
export function normalizeProjectColor(raw: unknown): ProjectColor | null {
  if (raw === null) return null;
  if (typeof raw === "string" && (PROJECT_COLORS as readonly string[]).includes(raw)) {
    return raw as ProjectColor;
  }
  throw new ProjectValidationError("Invalid project color");
}
