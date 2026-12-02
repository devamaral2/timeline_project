"use client";

import type { ArtifactDto } from "@repo/contracts";
import Link from "next/link";
import { ProjectMark } from "@/components/projects/project-line";
import { AgentStatusIcon } from "@/components/tasks/agent-status-icon";
import { agentStatusNames } from "@/components/tasks/agent-status-names";
import { artifactRowFacts } from "@/lib/artifacts/artifact-drawers";
import { visibleRowTags } from "@/lib/tasks/card-text";
import { ArtifactTypeCapsule } from "./ArtifactTypeCapsule";
import styles from "./notes.module.css";

/**
 * A Linha Pura Uniforme dos Artefatos: a cápsula do tipo, presa à primeira
 * linha; o título e a ponta direita (o número do tipo ou o quando, o status do
 * agente e o projeto); e a segunda linha com o apoio e as tags, na coluna do
 * título. O título leva ao detalhe.
 */
export function ArtifactRow({ artifact, now, userId }: { artifact: ArtifactDto; now: Date; userId: string }) {
  const { support, tags, figure, agentStatus } = artifactRowFacts(artifact, now);
  const { visible: visibleTags, hidden: hiddenTags } = visibleRowTags(tags, 3);
  const rightMeta = figure ?? support[0]?.text ?? null;
  const secondLine = figure ? support : support.slice(1);

  return (
    <li className={styles.artifactItem} data-artifact-item>
      <div className={styles.artifactRow}>
        <ArtifactTypeCapsule type={artifact.type} />
        <span className={styles.artifactMain}>
          <span className={styles.artifactLine1}>
            <Link href={`/${userId}/notas/${artifact.id}`} className={styles.artifactTitle}>{artifact.name}</Link>
            <span className={styles.artifactAside}>
              {rightMeta ? <span className={figure ? styles.artifactFigure : styles.artifactWhen}>{rightMeta}</span> : null}
              {agentStatus ? (
                <span className={styles.artifactStatus} data-status={agentStatus} title={agentStatusNames[agentStatus]}>
                  <AgentStatusIcon status={agentStatus} size={16} />
                </span>
              ) : null}
              {artifact.project ? <ProjectMark project={artifact.project} labelled /> : null}
            </span>
          </span>
          {secondLine.length > 0 || visibleTags.length > 0 ? (
            <span className={styles.artifactLine2}>
              {secondLine.length > 0 ? (
                <span className={styles.artifactSupport}>
                  {secondLine.map((part) => part.text).join(" · ")}
                </span>
              ) : null}
              {secondLine.length > 0 && visibleTags.length > 0 ? <span aria-hidden>·</span> : null}
              {visibleTags.length > 0 ? (
                <span className={styles.artifactTags}>
                  {visibleTags.map((tag) => <span key={tag}>#{tag}</span>)}
                  {hiddenTags > 0 ? <span className={styles.artifactTagMore}>+{hiddenTags}</span> : null}
                </span>
              ) : null}
            </span>
          ) : null}
        </span>
      </div>
    </li>
  );
}
