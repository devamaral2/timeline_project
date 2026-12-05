"use client";

import type { DeployRunSnapshot } from "@repo/contracts";
import { formatTime } from "@repo/timeline";
import { DetailSection } from "@/components/detail/detail-parts";
import { deployDurationLabel, deployProgress, deployRunElapsedMs, deployStartedLine } from "@/lib/deploy/deploy-run-model";
import { useNow } from "@/lib/tasks/use-now";
import styles from "./deploy-detail.module.css";

/**
 * A seção "Andamento": "N de M etapas", o tempo decorrido (mono, tabular), a barra com uma fatia por etapa, cada uma
 * na cor do estado dela (a lista de Sessões diz o estado por extenso, então a cor nunca é a única pista) e a linha
 * "Começou às HH:MM".
 */
export function DeployProgressSection({ run }: { run: DeployRunSnapshot }) {
  const now = useNow();
  const progress = deployProgress(run);
  // Antes de hidratar não há relógio: o tempo sai do que a API trouxe, para o servidor e o cliente concordarem.
  const elapsed = deployDurationLabel(deployRunElapsedMs(run, now ?? new Date(run.finishedAt ?? run.startedAt)));

  return (
    <DetailSection title="Andamento" labelId="deploy-progress">
      <div className={styles.progressHead}>
        <span className={styles.progressCount}>{progress.label}</span>
        <span className={styles.progressElapsed}>{elapsed}</span>
      </div>
      <div
        className={styles.bar}
        role="progressbar"
        aria-label={progress.label}
        aria-valuemin={0}
        aria-valuemax={progress.total}
        aria-valuenow={progress.done}
        aria-valuetext={progress.label}
      >
        {run.sessions.flatMap((session) =>
          session.steps.map((step) => <span key={`${session.id}/${step.id}`} className={styles.slice} data-state={step.state} aria-hidden />),
        )}
      </div>
      <p className={styles.startedLine}>{deployStartedLine(run, formatTime)}</p>
    </DetailSection>
  );
}
