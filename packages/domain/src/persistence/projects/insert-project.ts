import type { ProjectMark } from "../..";
import { projects } from "../database/tables";
import type { Tx } from "../shared/tx";
import { automaticMarkOf } from "./project-mark-rows";

/**
 * Grava um projeto novo com a marca automatica. Todo caminho que cria projeto passa por aqui; o banco recusa o que
 * tentar gravar um sem glifo.
 */
export async function insertProject(
  tx: Tx,
  project: { id: string; userId: string; name: string; personal: boolean; createdByRunId?: string; description?: string; repository?: string },
): Promise<ProjectMark> {
  const mark = await automaticMarkOf(tx, project);
  await tx.execute(projects.insert({ ...project, glyph: mark.glyph, glyphChosen: false, hue: mark.hue }));
  return mark;
}
