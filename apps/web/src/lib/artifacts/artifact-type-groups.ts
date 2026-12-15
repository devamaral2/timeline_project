import type { ArtifactDto } from "@repo/contracts";
import { ARTIFACT_TYPE_ORDER } from "./artifact-model";

/** Uma seção da lista de Artefatos: os artefatos de um tipo. */
export interface ArtifactTypeGroup {
  type: ArtifactDto["type"];
  artifacts: ArtifactDto[];
}

/**
 * As seções da lista de Artefatos, uma por tipo, na ordem de `ARTIFACT_TYPE_ORDER` (tipo que a ordem não conhece vai
 * para o fim). Só os tipos presentes viram seção; dentro de cada uma fica a ordem recebida da API (a mais recente
 * primeiro).
 */
export function artifactTypeGroupsOf(artifacts: readonly ArtifactDto[]): ArtifactTypeGroup[] {
  const byType = new Map<ArtifactDto["type"], ArtifactDto[]>();
  for (const artifact of artifacts) {
    const list = byType.get(artifact.type);
    if (list) list.push(artifact);
    else byType.set(artifact.type, [artifact]);
  }
  const rank = (type: ArtifactDto["type"]) => {
    const index = ARTIFACT_TYPE_ORDER.indexOf(type);
    return index === -1 ? ARTIFACT_TYPE_ORDER.length : index;
  };
  return [...byType.entries()]
    .sort(([left], [right]) => rank(left) - rank(right))
    .map(([type, list]) => ({ type, artifacts: list }));
}

/**
 * O tipo aberto na faixa de glifos: o que a pessoa escolheu ou, se ela ainda não escolheu ou o tipo saiu do que está à vista
 * (uma ficha o esvaziou), o primeiro. `undefined` sem nenhuma seção.
 */
export function openTypeOf(groups: readonly ArtifactTypeGroup[], chosen: string | null): ArtifactDto["type"] | undefined {
  return (groups.find((group) => group.type === chosen) ?? groups[0])?.type;
}
