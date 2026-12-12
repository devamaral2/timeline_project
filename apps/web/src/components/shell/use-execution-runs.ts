"use client";

import type { RequestDto, TaskCardDto } from "@repo/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { listRequests, REQUEST_STARTED_SIGNAL } from "@/lib/api/requests";
import { listTrackedTasks } from "@/lib/api/tasks";
import { type ExecutionRun, executionRunsOf, EXECUTION_STATUS_FILTER } from "@/lib/tasks/execution-runs";
import { useOpenAgentRefresh } from "@/lib/tasks/use-open-agent-refresh";

/** De quanto em quanto tempo a gaveta se relê quando não há execução em andamento. */
export const EXECUTION_IDLE_POLL_MS = 30_000;

/** O teto da lista de pedidos da API: as conversas abertas que ficam fora das 50 mais novas não entram. */
const REQUEST_LIST_LIMIT = 50;

/**
 * As execuções de agente em andamento: as tarefas da lista de tarefas acompanhadas (executor agente, status em andamento)
 * e as conversas com turno em andamento da lista de pedidos (`GET /api/requests`, que traz também as que ainda são
 * tarefas e as locais). Cada fonte guarda a última leitura boa: a que falha não apaga o que a outra mostra. Relê a cada 3 s enquanto houver alguma, que é o intervalo das listas. Parada, relê quando a janela volta ao foco,
 * logo depois de o próprio cliente abrir um pedido e a cada 30 s. Falha de leitura mantém o que já está à mostra.
 * Com `enabled` falso (a gaveta fora de cena) não lê; ao voltar, lê na hora.
 */
export function useExecutionRuns(enabled: boolean): ExecutionRun[] {
  const [runs, setRuns] = useState<ExecutionRun[]>([]);
  const cardsRef = useRef<TaskCardDto[]>([]);
  const requestsRef = useRef<RequestDto[]>([]);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);

  const refresh = useCallback(async () => {
    const [cards, requests] = await Promise.allSettled([
      listTrackedTasks({ actor: "agent", status: EXECUTION_STATUS_FILTER }),
      listRequests(REQUEST_LIST_LIMIT),
    ]);
    // A próxima batida tenta de novo; a fonte que falhou segue com o que já mostrava.
    if (cards.status === "fulfilled") cardsRef.current = cards.value;
    if (requests.status === "fulfilled") requestsRef.current = requests.value;
    if (aliveRef.current) setRuns(executionRunsOf(cardsRef.current, requestsRef.current));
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
