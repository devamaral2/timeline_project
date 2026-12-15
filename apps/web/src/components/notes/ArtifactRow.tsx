"use client";

import type { ArtifactDto } from "@repo/contracts";
import { Bookmark } from "lucide-react";
import Link from "next/link";
import { ProjectLine } from "@/components/projects/project-line";
import { AgentStatusIcon } from "@/components/tasks/agent-status-icon";
import { agentStatusNames } from "@/components/tasks/agent-status-names";
import { SwipeRow } from "@/components/threads/SwipeRow";
import type { ArtifactSwipe, ArtifactSwipeAction } from "@/lib/artifacts/artifact-swipe";
import { artifactRowFacts, artifactRowLayout } from "@/lib/artifacts/artifact-row";
import { artifactTypeName } from "@/lib/artifacts/artifact-model";
import { ArtifactTypeCapsule } from "./ArtifactTypeCapsule";
import styles from "./notes.module.css";

/**
 * A linha dos Artefatos, em três linhas e sem nada na frente: o título e, na ponta direita, o status do agente, o nome
 * do tipo e a cápsula dele; o projeto (marca e nome), o quando e as tags; e o começo da descrição, cortado em uma linha
 * (o número do tipo abre a linha). O título leva ao detalhe, e o alvo do link cobre a linha inteira.
 *
 * A linha desliza para a direita (`SwipeRow`): guarda o artefato em Salvos ou, no que já está salvo, o tira de lá. Sem `swipe` (a
 * sessão somente leitura) ela é só uma linha. Nada na linha apaga: excluir só existe no detalhe. `showSaved` põe a marca de
 * salvo ao lado do nome do tipo (os painéis dos tipos; em Salvos todo artefato está salvo e a marca seria ruído).
 */
export function ArtifactRow({ artifact, now, userId, swipe, onSwipe, onSwipeChange, onSwipeLeave, showSaved = false }: {
  artifact: ArtifactDto;
  now: Date;
  userId: string;
  swipe?: ArtifactSwipe;
  onSwipe?: (artifact: ArtifactDto, action: ArtifactSwipeAction) => void;
  onSwipeChange?: (artifact: ArtifactDto, action: ArtifactSwipeAction) => void;
  onSwipeLeave?: (artifact: ArtifactDto, action: ArtifactSwipeAction) => void;
  showSaved?: boolean;
}) {
  const { updated, figure, description, alert, tags: visibleTags, hiddenTags, agentStatus } = artifactRowLayout(artifactRowFacts(artifact, now));

  return (
    <SwipeRow
      variant="task"
      toRight={swipe?.toRight ?? null}
      toLeft={null}
      onCommit={(action) => onSwipe?.(artifact, action)}
      onChange={(action) => onSwipeChange?.(artifact, action)}
      onLeave={(action) => onSwipeLeave?.(artifact, action)}
    >
      <div className={styles.artifactRow} data-artifact-item>
        <span className={styles.artifactLine1}>
          <Link href={`/${userId}/notas/${artifact.id}`} className={styles.artifactTitle}>{artifact.name}</Link>
          <span className={styles.artifactAside}>
            {agentStatus ? (
              <span className={styles.artifactStatus} data-status={agentStatus} title={agentStatusNames[agentStatus]}>
                <AgentStatusIcon status={agentStatus} size={16} />
              </span>
            ) : null}
            {showSaved && artifact.bookmarkedAt ? <Bookmark className={styles.artifactSaved} role="img" aria-label="Salvo" /> : null}
            <span className={styles.artifactTypeName}>{artifactTypeName(artifact.type)}</span>
            {/* O nome do tipo já está escrito ao lado: a cápsula só desenha. */}
            <span aria-hidden className={styles.artifactCapsule}><ArtifactTypeCapsule type={artifact.type} /></span>
          </span>
        </span>
        <span className={styles.artifactLine2}>
          {artifact.project ? <ProjectLine project={artifact.project} markFirst /> : null}
          <span className={styles.artifactWhen}>{updated}</span>
          {visibleTags.length > 0 ? (
            <span className={styles.artifactTags}>
              {visibleTags.map((tag) => <span key={tag}>#{tag}</span>)}
              {hiddenTags > 0 ? <span>+{hiddenTags}</span> : null}
            </span>
          ) : null}
        </span>
        {figure || description ? (
          <span className={styles.artifactLine3}>
            {figure ? <span className={styles.artifactFigure}>{figure}</span> : null}
            {figure && description ? <span aria-hidden>·</span> : null}
            {description ? <span className={alert ? styles.artifactAlert : styles.artifactDescription}>{description}</span> : null}
          </span>
        ) : null}
      </div>
    </SwipeRow>
  );
}
