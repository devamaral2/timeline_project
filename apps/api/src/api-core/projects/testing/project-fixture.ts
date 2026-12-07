import type { ProjectDto } from "@repo/contracts";

/** Um projeto para os testes sem banco, com a marca automatica de um `diario` ou uma qualquer nos demais. */
export function projectFixture(id: string, name: string, personal = false): ProjectDto {
  return { id, name, personal, glyph: personal ? "wave" : "sun", glyphChosen: false, hue: personal ? null : 200 };
}
