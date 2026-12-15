"use client";

import type { ArtifactDto } from "@repo/contracts";
import Link from "next/link";
import { ProjectLine } from "@/components/projects/project-line";
import { AgentStatusIcon } from "@/components/tasks/agent-status-icon";
import { agentStatusNames } from "@/components/tasks/agent-status-names";
import { artifactRowFacts, artifactRowLayout } from "@/lib/artifacts/artifact-row";
import { artifactTypeName } from "@/lib/artifacts/artifact-model";
import { ArtifactTypeCapsule } from "./ArtifactTypeCapsule";
import styles from "./notes.module.css";

/**
 * A linha dos Artefatos, em três linhas e sem nada na frente: o título e, na ponta direita, o status do agente, o nome
 * do tipo e a cápsula dele; o projeto (marca e nome), o quando e as tags; e o começo da descrição, cortado em uma linha
 * (o número do tipo abre a linha). O título leva ao detalhe, e o alvo do link cobre a linha inteira.
 */
export function ArtifactRow({ artifact, now, userId }: { artifact: ArtifactDto; now: Date; userId: string }) {
  const { updated, figure, description, alert, tags: visibleTags, hiddenTags, agentStatus } = artifactRowLayout(artifactRowFacts(artifact, now));

  return (
    <li className={styles.artifactItem} data-artifact-item>
      <div className={styles.artifactRow}>
        <span className={styles.artifactLine1}>
          <Link href={`/${userId}/notas/${artifact.id}`} className={styles.artifactTitle}>{artifact.name}</Link>
          <span className={styles.artifactAside}>
            {agentStatus ? (
              <span className={styles.artifactStatus} data-status={agentStatus} title={agentStatusNames[agentStatus]}>
                <AgentStatusIcon status={agentStatus} size={16} />
              </span>
            ) : null}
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
    </li>
  );
}
