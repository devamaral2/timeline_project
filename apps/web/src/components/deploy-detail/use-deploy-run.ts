"use client";

import type { DeployRunSnapshot } from "@repo/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiRequestError } from "@/lib/api/client-request";
import { getDeployRun } from "@/lib/api/tasks";
import { isDeployRunning } from "@/lib/deploy/deploy-run-model";
import { AGENT_REQUEST_POLL_MS } from "@/lib/tasks/agent-request-model";

export type DeployRunLoad = "loading" | "ready" | "missing" | "error";

/**
 * Lê o detalhe de deploy da tarefa e, enquanto o pipeline roda, o relê no compasso do detalhe de agente
 * (`AGENT_REQUEST_POLL_MS`), chamando `onTick` a cada batida para reler a tarefa (o status e o fim vêm dela). Para
 * quando a execução termina, depois da última batida. Falha numa releitura mantém a última versão na tela; a próxima
 * tenta de novo. `reload` é o puxão na tela: a falha mantém o que está na tela e volta para quem pediu, que avisa.
 * Não passa por `getRequest`: a tarefa de deploy não é um pedido.
 */
export function useDeployRun(
  taskId: string,
  onTick: () => Promise<void>,
  /** Troca a rota da leitura (o deploy que vive numa execução do agente); sem ela é a da tarefa. */
  readRun: (id: string) => Promise<DeployRunSnapshot> = getDeployRun,
): { run: DeployRunSnapshot | null; load: DeployRunLoad; reload: () => Promise<void> } {
  const [run, setRun] = useState<DeployRunSnapshot | null>(null);
  const [load, setLoad] = useState<DeployRunLoad>("loading");
  const tickRef = useRef(onTick);

  useEffect(() => {
    tickRef.current = onTick;
  });

  useEffect(() => {
    let cancelled = false;
    setLoad("loading");
    readRun(taskId).then(
      (loaded) => {
        if (cancelled) return;
        setRun(loaded);
        setLoad("ready");
      },
      (error: unknown) => {
        if (!cancelled) setLoad(isMissing(error) ? "missing" : "error");
      },
    );
    return () => { cancelled = true; };
  }, [taskId, readRun]);

  const running = run !== null && isDeployRunning(run);

  useEffect(() => {
    if (!running) return;
    let cancelled = false;
    let busy = false;
    const timer = setInterval(() => {
      if (busy) return;
      busy = true;
      void (async () => {
        try {
          const next = await readRun(taskId);
          if (cancelled) return;
          setRun(next);
          await tickRef.current();
        } catch {
          // Falha numa releitura: a tela mantém o que já mostra e a próxima batida tenta de novo.
        } finally {
          busy = false;
        }
      })();
    }, AGENT_REQUEST_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [running, taskId, readRun]);

  const reload = useCallback(async () => {
    setRun(await readRun(taskId));
    setLoad("ready");
  }, [taskId, readRun]);

  return { run, load, reload };
}

/** A tarefa de outro usuário responde 403 e a que não é de deploy 404: a tela diz só que não há execução. */
function isMissing(error: unknown): boolean {
  return error instanceof ApiRequestError && (error.kind === "not_found" || error.kind === "forbidden");
}
