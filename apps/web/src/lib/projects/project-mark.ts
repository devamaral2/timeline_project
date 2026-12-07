import type { CSSProperties } from "react";
import type { ProjectDto } from "@repo/contracts";

/**
 * O estilo da marca de um projeto: só o matiz em uso (`--project-hue`), que vem pronto do servidor. A luminosidade e o
 * croma ficam no CSS, por token. Na marca neutra (`null`) não há matiz e vale a cor neutra do CSS.
 */
export function projectMarkStyle(project: Pick<ProjectDto, "hue">): CSSProperties {
  if (project.hue === null) return {};
  return { "--project-hue": project.hue } as CSSProperties;
}
