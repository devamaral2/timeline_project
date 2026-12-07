import type { ProjectDto } from "@repo/contracts";
import { projectGlyphId, projectHueOf } from "@repo/theme";

/** Um projeto como a API o manda quando a pessoa não escolheu nada: com a marca automática dele em uso. */
export function projectFixture(id: string, name: string, personal = false): ProjectDto {
  return { id, name, personal, glyph: projectGlyphId({ name, personal }), glyphChosen: false, hue: projectHueOf({ name, personal }) };
}
