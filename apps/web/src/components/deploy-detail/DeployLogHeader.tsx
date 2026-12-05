import { isDeployLogLive } from "@/lib/deploy/deploy-log-model";
import type { DeployStep } from "@repo/contracts";
import styles from "./deploy-detail.module.css";

/** O cabeçalho do painel do log: o nome da etapa e, só enquanto ela roda, o aviso "Ao vivo" (o ponto pulsa, e para com movimento reduzido). */
export function DeployLogHeader({ step, readSaysRunning }: { step: Pick<DeployStep, "name" | "state">; readSaysRunning: boolean | null }) {
  return (
    <div className={styles.logHead}>
      <span className={styles.logName}>{step.name}</span>
      {isDeployLogLive(step, readSaysRunning) ? (
        <span className={styles.live}>
          <span className={styles.liveDot} aria-hidden />
          Ao vivo
        </span>
      ) : null}
    </div>
  );
}
