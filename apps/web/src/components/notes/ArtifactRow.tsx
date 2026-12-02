"use client";

import type { ArtifactDto } from "@repo/contracts";
import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { ProjectMark } from "@/components/projects/project-line";
import { AgentStatusIcon } from "@/components/tasks/agent-status-icon";
import { agentStatusNames } from "@/components/tasks/agent-status-names";
import { artifactRowFacts } from "@/lib/artifacts/artifact-drawers";
import { artifactPreviewOf } from "@/lib/artifacts/artifact-preview";
import { visibleRowTags } from "@/lib/tasks/card-text";
import { ArtifactTypeCapsule } from "./ArtifactTypeCapsule";
import styles from "./notes.module.css";

/**
 * A Linha Pura Uniforme dos Artefatos: a cápsula do tipo, o título, a ponta
 * direita (o número do tipo ou o quando, o status do agente e o projeto) e a
 * segunda linha com o apoio e as tags. O título leva ao detalhe; o chevron
 * abre, ali mesmo, a leitura rápida do que aquele tipo tem.
 */
export function ArtifactRow({ artifact, now, userId }: { artifact: ArtifactDto; now: Date; userId: string }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const { support, tags, figure, agentStatus } = artifactRowFacts(artifact, now);
  const { visible: visibleTags, hidden: hiddenTags } = visibleRowTags(tags, 3);
  const rightMeta = figure ?? support[0]?.text ?? null;
  const secondLine = figure ? support : support.slice(1);
  const preview = open ? artifactPreviewOf(artifact) : null;
  const drawerId = `artefato-${artifact.id}-previa`;

  function close() {
    setOpen(false);
    button.current?.focus();
  }

  return (
    <li className={styles.artifactItem} data-artifact-item>
      <div
        className={styles.artifactRow}
        data-expanded={open || undefined}
      >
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
        <button
          ref={button}
          type="button"
          className={styles.expandButton}
          aria-expanded={open}
          aria-controls={drawerId}
          aria-label={`${open ? "Recolher" : "Prévia de"} “${artifact.name}”`}
          onClick={() => setOpen((current) => !current)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && open) {
              event.preventDefault();
              close();
            }
          }}
        >
          <ChevronDown aria-hidden data-open={open || undefined} />
        </button>
      </div>
      {preview ? (
        <div className={styles.artifactDrawer} id={drawerId}>
          {preview.alert ? <p className={styles.artifactAlert}>{preview.alert}</p> : null}
          {preview.macros ? (
            <div className={styles.artifactMacros}>
              {preview.macros.map((macro) => (
                <span key={macro.tone} className={styles.artifactMacro} data-tone={macro.tone}>
                  <i aria-hidden />{macro.label} {macro.value}
                </span>
              ))}
            </div>
          ) : null}
          {preview.excerpt ? <p className={styles.artifactExcerpt}>{preview.excerpt}</p> : null}
          {preview.facts.length > 0 ? (
            <dl className={styles.artifactFacts}>
              {preview.facts.map((fact) => (
                <div key={`${fact.label}-${fact.value}`}>
                  <dt>{fact.label}</dt>
                  <dd>{fact.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
