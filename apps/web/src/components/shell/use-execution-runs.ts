"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { listRequests, REQUEST_STARTED_SIGNAL } from "@/lib/api/requests";
import { CONVERSATION_REQUEST_LIMIT } from "@/lib/tasks/conversation-cards";
import { type ExecutionRun, executionRunsOf } from "@/lib/tasks/execution-runs";
import { useOpenAgentRefresh } from "@/lib/tasks/use-open-agent-refresh";

/** De quanto em quanto tempo a gaveta se relê quando não há execução em andamento. */
export const EXECUTION_IDLE_POLL_MS = 30_000;

/**
 * As conversas com turno em andamento da lista de pedidos (`GET /api/requests`, que traz também as locais). Relê a cada 3 s
 * enquanto houver alguma, que é o intervalo das listas. Parada, relê quando a janela volta ao foco, logo depois de o
 * próprio cliente abrir um pedido e a cada 30 s. Falha de leitura mantém o que já está à mostra. Com `enabled` falso (a
 * gaveta fora de cena) não lê; ao voltar, lê na hora.
 */
export function useExecutionRuns(enabled: boolean): ExecutionRun[] {
  const [runs, setRuns] = useState<ExecutionRun[]>([]);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);

  const refresh = useCallback(async () => {
    try {
      const requests = await listRequests(CONVERSATION_REQUEST_LIMIT);
      if (aliveRef.current) setRuns(executionRunsOf(requests));
    } catch {
      // A próxima batida tenta de novo; fica o que já estava à mostra.
    }
  }, []);

  // Ao entrar em cena lê na hora.
  useEffect(() => {
    if (enabled) void refresh();
  }, [enabled, refresh]);

  const busy = runs.length > 0;
  useOpenAgentRefresh(enabled && busy, refresh);

  useEffect(() => {
    if (!enabled) return;
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    window.addEventListener(REQUEST_STARTED_SIGNAL, onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener(REQUEST_STARTED_SIGNAL, onFocus);
    };
  }, [enabled, refresh]);

  useEffect(() => {
    if (!enabled || busy) return;
    const timer = setInterval(() => void refresh(), EXECUTION_IDLE_POLL_MS);
    return () => clearInterval(timer);
  }, [enabled, busy, refresh]);

  return runs;
}
