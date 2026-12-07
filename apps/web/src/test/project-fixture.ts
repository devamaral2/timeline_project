import type { ProjectDto } from "@repo/contracts";
import { hueForTag } from "@repo/theme";

/**
 * Um projeto como a API o manda: com a marca em uso. Sem `mark`, o `diario` vem na onda e neutro, e os outros no
 * `sun`, no matiz que o nome daria a uma tag. Quem precisa de outra marca a passa em `mark`.
 */
export function projectFixture(id: string, name: string, personal = false, mark: Partial<ProjectDto> = {}): ProjectDto {
  return {
    id,
    name,
    personal,
    glyph: personal ? "wave" : "sun",
    glyphChosen: false,
    hue: personal ? null : hueForTag(name),
    ...mark,
  };
}
