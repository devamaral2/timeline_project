import type { CSSProperties } from "react";
import type { ProjectDto } from "@repo/contracts";
import { projectHueOf } from "@repo/theme";

/**
 * O estilo da marca de um projeto: só o matiz (`--project-hue`), que vem da cor escolhida pelo usuário ou, quando
 * ausente, do nome pela regra das tags (`hueForTag`, em `@repo/theme`), para web e Android pintarem igual.
 * A luminosidade e o croma ficam no CSS, por token. Quando o resultado é neutro (`null`), não há matiz e vale a
 * cor neutra do CSS.
 */
export function projectMarkStyle(project: Pick<ProjectDto, "name" | "personal" | "color">): CSSProperties {
  const hue = projectHueOf(project);
  if (hue === null) return {};
  return { "--project-hue": hue } as CSSProperties;
}
