"use client";

import { type AgentRunDetailDto, type AgentRunStatus, isOpenAgentRun } from "@repo/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { agentRunStreamUrl, getAgentRun, listAgentRunUpdates } from "@/lib/api/agent-runs";
import { applyUpdates, emptyTimeline, type Timeline } from "./timeline";

const PAGE_SIZE = 200;
/** Espera antes de abrir o stream de novo depois de uma queda que o navegador nao reconecta sozinho. */
export const RECONNECT_MS = 2000;
/** Junta as leituras do detalhe pedidas por ferramentas que acabam em rajada. */
const DETAIL_REFRESH_MS = 300;

export type RunConnection = "loading" | "live" | "reconnecting" | "closed";

export interface AgentRunView {
  detail: AgentRunDetailDto | null;
  timeline: Timeline;
  /** O status mais novo que se sabe: a atualizacao que fecha a execucao chega antes da releitura do detalhe. */
  status: AgentRunStatus | null;
  connection: RunConnection;
  /** O detalhe nao abriu (execucao inexistente ou API fora do ar). */
  error: "not_found" | "failed" | null;
  /** Relê o detalhe: as tarefas e os artefatos que a execucao criou, ou o status depois de um cancelamento. */
  refreshDetail: (strict?: boolean) => Promise<void>;
  /** Relê o log do cursor em diante: a escrita aprovada entra nele depois que a execução acabou e o stream fechou. */
  refreshUpdates: () => Promise<void>;
}

const statusOfOutcome = (status: string): AgentRunStatus | null =>
  status === "awaiting_user" || status === "succeeded" || status === "failed" || status === "cancelled" ? status : null;

/**
 * Acompanha uma execucao: le o detalhe e o log inteiro pelas paginas (recarregar a pagina reconstroi tudo, sem perder o
 * que ja foi gerado) e, se ela ainda anda, abre o stream a partir do cursor. O stream que fecha sozinho (a execucao
 * acabou, ou 204 de uma que ja tinha acabado) nao e reaberto; uma queda de verdade reabre do ultimo cursor.
 */
export function useAgentRun(runId: string): AgentRunView {
  const [detail, setDetail] = useState<AgentRunDetailDto | null>(null);
  const [timeline, setTimeline] = useState<Timeline>(emptyTimeline);
  const [connection, setConnection] = useState<RunConnection>("loading");
  const [error, setError] = useState<AgentRunView["error"]>(null);
  // A linha do tempo mora tambem numa ref: o cursor tem de estar certo na hora em que a proxima pagina ou o stream o le.
  const timelineRef = useRef<Timeline>(emptyTimeline());
  const aliveRef = useRef(true);
  const runRef = useRef(runId);

  const refreshDetail = useCallback(async (strict = false) => {
    try {
      const next = await getAgentRun(runId);
      if (aliveRef.current) setDetail(next);
    } catch (error) {
      // A releitura e um complemento: a que falhou deixa o que ja esta na tela. `strict` avisa quem precisa saber que falhou.
      if (strict) throw error;
    }
  }, [runId]);

  const apply = useCallback((updates: Parameters<typeof applyUpdates>[1]) => {
    timelineRef.current = applyUpdates(timelineRef.current, updates);
    setTimeline(timelineRef.current);
  }, []);

  /** As paginas do log do cursor em diante; diz se ele ja fechou. Para se `current` deixar de valer. */
  const readLog = useCallback(
    async (current: () => boolean): Promise<boolean> => {
      for (;;) {
        const page = await listAgentRunUpdates(runId, timelineRef.current.cursor, PAGE_SIZE);
        if (!current()) return false;
        apply(page.items);
        if (page.items.length < PAGE_SIZE) return page.finished;
      }
    },
    [runId, apply],
  );

  const refreshUpdates = useCallback(async () => {
    try {
      // Outra execucao na tela recomeca a linha do tempo: a releitura da anterior nao entra nela.
      await readLog(() => aliveRef.current && runRef.current === runId);
    } catch {
      // Um complemento: sem ele fica o que ja esta na tela.
    }
  }, [readLog, runId]);

  useEffect(() => {
    aliveRef.current = true;
    runRef.current = runId;
    timelineRef.current = emptyTimeline();
    let source: EventSource | undefined;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    let detailTimer: ReturnType<typeof setTimeout> | undefined;
    setDetail(null);
    setTimeline(emptyTimeline());
    setConnection("loading");
    setError(null);

    const scheduleDetail = () => {
      clearTimeout(detailTimer);
      detailTimer = setTimeout(() => void refreshDetail(), DETAIL_REFRESH_MS);
    };

    const open = () => {
      if (!aliveRef.current) return;
      const stream = new EventSource(agentRunStreamUrl(runId, timelineRef.current.cursor));
      source = stream;
      stream.onopen = () => setConnection("live");
      stream.onmessage = (message) => {
        let update: Parameters<typeof applyUpdates>[1][number];
        try {
          update = JSON.parse(message.data);
        } catch {
          return;
        }
        apply([update]);
        if (update.type === "tool.finished") scheduleDetail();
        if (update.type === "run.finished") {
          // O servidor fecha o stream depois dela; fechar daqui evita a reconexao que terminaria num 204.
          stream.close();
          setConnection("closed");
          void refreshDetail();
        }
      };
      stream.onerror = () => {
        // O navegador reconecta sozinho (CONNECTING) com o Last-Event-ID. FECHADO e outra coisa: um 204 (a execucao
        // acabou), uma sessao que expirou (o EventSource nao renova) ou uma queda; o detalhe, que renova a sessao, diz qual.
        if (stream.readyState !== EventSource.CLOSED) {
          setConnection("reconnecting");
          return;
        }
        void (async () => {
          try {
            const latest = await getAgentRun(runId);
            if (!aliveRef.current) return;
            setDetail(latest);
            // Aguardando resposta (ADR 0046) tambem fecha o stream: a resposta abre outra execucao, e o que ainda entra neste log
            // (a escrita aprovada) se le com `refreshUpdates`.
            if (!isOpenAgentRun(latest.status)) {
              setConnection("closed");
              return;
            }
          } catch {
            // Sem o detalhe nao se sabe: tenta o stream de novo.
          }
          if (!aliveRef.current) return;
          setConnection("reconnecting");
          reconnectTimer = setTimeout(open, RECONNECT_MS);
        })();
      };
    };

    void (async () => {
      try {
        const first = await getAgentRun(runId);
        if (!aliveRef.current) return;
        setDetail(first);
        // O log inteiro pelas paginas, a partir do zero: e o que reconstroi a execucao depois de um recarregamento.
        const finished = await readLog(() => aliveRef.current);
        if (!aliveRef.current) return;
        if (finished) {
          setConnection("closed");
          // O detalhe lido no comeco pode ser de antes do fim.
          if (isOpenAgentRun(first.status)) void refreshDetail();
          return;
        }
        open();
      } catch (failure) {
        if (!aliveRef.current) return;
        setError((failure as { kind?: string }).kind === "not_found" ? "not_found" : "failed");
        setConnection("closed");
      }
    })();

    return () => {
      aliveRef.current = false;
      clearTimeout(reconnectTimer);
      clearTimeout(detailTimer);
      source?.close();
    };
  }, [runId, refreshDetail, apply, readLog]);

  const status = (timeline.finished ? statusOfOutcome(timeline.finished.status) : null) ?? detail?.status ?? null;
  return { detail, timeline, status, connection, error, refreshDetail, refreshUpdates };
}
