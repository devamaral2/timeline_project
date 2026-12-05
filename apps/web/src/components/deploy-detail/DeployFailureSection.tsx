"use client";

import type { DeployRunSnapshot } from "@repo/contracts";
import { DetailSection } from "@/components/detail/detail-parts";
import { deployFailure } from "@/lib/deploy/deploy-run-model";
import styles from "./deploy-detail.module.css";

/**
 * A seção "Falha": só aparece quando o deploy falhou. Traz a conclusão do pipeline, a etapa que falhou e o aviso de
 * que o commit ficou marcado e o timer não repete até a `main` mudar.
 */
export function DeployFailureSection({ run }: { run: DeployRunSnapshot }) {
  const failure = deployFailure(run);
  if (!failure) return null;

  return (
    <DetailSection title="Falha" labelId="deploy-failure">
      <div className={styles.failure}>
        {failure.conclusion ? <p className={styles.failureConclusion}>{failure.conclusion}</p> : null}
        {failure.stepName ? <p className={styles.failureStep}>Etapa: <span className={styles.mono}>{failure.stepName}</span></p> : null}
        <p className={styles.failureNotice}>{failure.timerNotice}</p>
      </div>
    </DetailSection>
  );
}
