"use client";

import type { DeployStep } from "@repo/contracts";
import { deployLogText } from "@/lib/deploy/deploy-log-model";
import styles from "./deploy-detail.module.css";
import { useDeployStepLog } from "./use-deploy-step-log";

/**
 * O log da etapa escolhida (ADR 0031), no corpo da gaveta aberta, abaixo da lista de etapas: o texto em mono, que
 * avança sozinho enquanto a etapa roda. Painel simples; as cores do terminal, a hora de cada trecho, o "Ao vivo" e o
 * seguimento do fim são do ticket seguinte (#254).
 */
export function DeployLogPanel({ taskId, step }: { taskId: string; step: DeployStep }) {
  const log = useDeployStepLog(taskId, step);
  const text = deployLogText(log.chunks);

  return (
    <section className={styles.log} aria-label={`Log de ${step.name}`}>
      {text !== "" ? (
        <pre className={styles.logText}>
          {text}
        </pre>
      ) : log.removed ? (
        <p className={styles.logEmpty}>Log removido</p>
      ) : log.loaded && !log.failed ? (
        <p className={styles.logEmpty}>Sem log ainda.</p>
      ) : null}
      {log.failed ? (
        <p className={styles.logNotice} role="status">
          Não foi possível ler o log. Tentando de novo.
        </p>
      ) : null}
    </section>
  );
}
