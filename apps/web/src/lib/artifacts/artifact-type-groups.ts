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
 * Todas as seções da faixa de Artefatos: um por tipo de `ARTIFACT_TYPE_ORDER`, ainda que nenhum artefato seja dele (a faixa mostra
 * os tipos que existem, nao so os que ja tem artefato), e no fim os tipos presentes que a ordem nao conhece.
 */
export function allArtifactTypeGroupsOf(artifacts: readonly ArtifactDto[]): ArtifactTypeGroup[] {
  const present = artifactTypeGroupsOf(artifacts);
  const known = ARTIFACT_TYPE_ORDER.map((type) => present.find((group) => group.type === type) ?? { type, artifacts: [] });
  return [...known, ...present.filter((group) => !ARTIFACT_TYPE_ORDER.includes(group.type))];
}

/**
 * O tipo aberto na faixa de glifos: o que a pessoa escolheu ou, se ela ainda não escolheu ou o tipo saiu do que está à vista
 * (uma ficha o esvaziou), o primeiro. `undefined` sem nenhuma seção.
 */
export function openTypeOf(groups: readonly ArtifactTypeGroup[], chosen: string | null): ArtifactDto["type"] | undefined {
  return (groups.find((group) => group.type === chosen) ?? groups[0])?.type;
}

/** A chave do painel Salvos, que vem antes dos tipos; nenhum tipo de artefato tem este nome. */
export const SAVED_KEY = "saved";

/** Os artefatos salvos, do salvo mais recentemente para o mais antigo (`bookmarkedAt`); empate fica na ordem recebida. */
export function savedArtifactsOf(artifacts: readonly ArtifactDto[]): ArtifactDto[] {
  return artifacts
    .filter((artifact) => artifact.bookmarkedAt)
    .map((artifact, index) => ({ artifact, index }))
    .sort((left, right) => (right.artifact.bookmarkedAt ?? "").localeCompare(left.artifact.bookmarkedAt ?? "") || left.index - right.index)
    .map(({ artifact }) => artifact);
}

/**
 * O painel aberto: o escolhido se ele ainda existe (Salvos sempre existe) ou, sem escolha ou com o tipo fora do que esta a vista,
 * o primeiro tipo; sem nenhum tipo, Salvos.
 */
export function openPanelOf(groups: readonly ArtifactTypeGroup[], chosen: string | null): string {
  if (chosen === SAVED_KEY) return SAVED_KEY;
  return openTypeOf(groups, chosen) ?? SAVED_KEY;
}

/** Onde a tela abre pela primeira vez: Salvos se ha algo salvo, senao o primeiro tipo que tem artefato. */
export function initialPanelOf(artifacts: readonly ArtifactDto[]): string {
  return savedArtifactsOf(artifacts).length > 0 ? SAVED_KEY : (artifactTypeGroupsOf(artifacts)[0]?.type ?? SAVED_KEY);
}
