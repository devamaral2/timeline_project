"use client";

import type { DeployStep, DeployStepLogRead } from "@repo/contracts";
import { useEffect, useRef, useState } from "react";
import { getDeployStepLog } from "@/lib/api/tasks";
import { DEPLOY_LOG_POLL_MS, type DeployLogState, EMPTY_DEPLOY_LOG, keepsReadingDeployLog, mergeDeployLog } from "@/lib/deploy/deploy-log-model";

export interface DeployStepLogView extends DeployLogState {
  /** A primeira leitura já voltou (com ou sem texto). */
  loaded: boolean;
  /** A última leitura falhou: o que está na tela fica, e a próxima batida tenta de novo. */
  failed: boolean;
  /** O que a última leitura disse sobre a etapa rodar; `null` antes da primeira leitura. */
  running: boolean | null;
}

const START: DeployStepLogView = { ...EMPTY_DEPLOY_LOG, loaded: false, failed: false, running: null };

/**
 * Lê o log da etapa escolhida e o relê a cada `DEPLOY_LOG_POLL_MS` enquanto a etapa roda (ou enquanto falta ler o que o
 * instantâneo declara, ou enquanto a última leitura falhou). Cada leitura pede só o que passou do deslocamento já lido: o texto não é baixado de novo. Trocar
 * a etapa recomeça do zero, sem mostrar o log da anterior.
 */
export type ReadDeployStepLog = (stepId: string, offset: number) => Promise<DeployStepLogRead>;

export function useDeployStepLog(taskId: string, step: DeployStep, readLog?: ReadDeployStepLog): DeployStepLogView {
  const [view, setView] = useState<{ key: string; value: DeployStepLogView }>({ key: "", value: START });
  const stepRef = useRef(step);
  const readRef = useRef(readLog);
  const key = `${taskId}/${step.id}`;

  useEffect(() => {
    stepRef.current = step;
    readRef.current = readLog;
  });

  useEffect(() => {
    let cancelled = false;
    let busy = false;
    let state: DeployLogState = EMPTY_DEPLOY_LOG;
    let running = false;
    // A última leitura falhou: a próxima batida tenta de novo mesmo que nada mais peça leitura (etapa terminada, logBytes 0).
    let lastReadFailed = false;

    async function pull(): Promise<void> {
      if (busy) return;
      busy = true;
      try {
        const read = await (readRef.current ?? ((stepId: string, offset: number) => getDeployStepLog(taskId, stepId, offset)))(stepRef.current.id, state.nextOffset);
        if (cancelled) return;
        state = mergeDeployLog(state, read);
        running = read.running;
        lastReadFailed = false;
        setView({ key, value: { ...state, loaded: true, failed: false, running } });
      } catch {
        // Falha numa leitura: a tela mantém o texto e a próxima batida tenta de novo.
        lastReadFailed = true;
        if (!cancelled) setView((current) => ({ key, value: { ...(current.key === key ? current.value : START), failed: true } }));
      } finally {
        busy = false;
      }
    }

    void pull();
    const timer = setInterval(() => {
      if (lastReadFailed || keepsReadingDeployLog(stepRef.current, state, running)) void pull();
    }, DEPLOY_LOG_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [taskId, key]);

  return view.key === key ? view.value : START;
}
