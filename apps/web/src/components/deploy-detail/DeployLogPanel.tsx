"use client";

import type { DeployStep } from "@repo/contracts";
import { formatTime } from "@repo/timeline";
import { useMemo } from "react";
import { type DeployLogLine, deployLogEmptyMessage, deployLogLines } from "@/lib/deploy/deploy-log-model";
import { DeployLogBody } from "./DeployLogBody";
import { DeployLogFooter } from "./DeployLogFooter";
import { DeployLogHeader } from "./DeployLogHeader";
import styles from "./deploy-detail.module.css";
import { type DeployStepLogView, type ReadDeployStepLog, useDeployStepLog } from "./use-deploy-step-log";
import { useLogFollow } from "./use-log-follow";

/**
 * O que o corpo diz quando não há linhas. Na fila e pulada não há o que esperar da leitura (a mensagem vem do estado);
 * nos demais, só depois da primeira leitura que não falhou, para não anunciar "sem log" antes de saber.
 */
function logMessage(step: DeployStep, log: DeployStepLogView, lines: readonly DeployLogLine[]): string | null {
  if (lines.length > 0) return null;
  if (log.removed) return "Log removido";
  const known = step.state === "pending" || step.state === "skipped" || (log.loaded && !log.failed);
  return known ? deployLogEmptyMessage(step) : null;
}

/**
 * O log da etapa escolhida (ADR 0031), no corpo da gaveta aberta, abaixo da lista de etapas, como no desenho: um cartão
 * com o cabeçalho (nome e "Ao vivo"), o corpo em mono (cores do terminal no tom do tema e a hora de cada pedaço) e o
 * rodapé com "Seguir automaticamente" e "Ir para o final". A região tem o nome da etapa para o leitor de tela.
 */
/** `readLog` troca a rota de leitura (o deploy que vive numa execução do agente); sem ele o log é o da tarefa. */
export function DeployLogPanel({ taskId, step, readLog }: { taskId: string; step: DeployStep; readLog?: ReadDeployStepLog }) {
  const log = useDeployStepLog(taskId, step, readLog);
  const lines = useMemo(() => deployLogLines(log.chunks, formatTime), [log.chunks]);
  const follow = useLogFollow(lines);

  return (
    <section className={styles.log} aria-label={`Log de ${step.name}`}>
      <DeployLogHeader step={step} readSaysRunning={log.running} />
      <DeployLogBody lines={lines} message={logMessage(step, log, lines)} bodyRef={follow.bodyRef} onScroll={follow.onScroll} />
      {log.failed ? (
        <p className={styles.logNotice} role="status">
          Não foi possível ler o log. Tentando de novo.
        </p>
      ) : null}
      <DeployLogFooter follow={follow.follow} onToggleFollow={follow.toggle} onJumpToEnd={follow.jumpToEnd} />
    </section>
  );
}
