"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { applyUpdates, emptyTimeline, type Timeline } from "@/lib/agent-runs/timeline";
import { listAgentRunUpdates } from "@/lib/api/agent-runs";
import { useOpenAgentRefresh } from "@/lib/tasks/use-open-agent-refresh";

const PAGE_SIZE = 200;
const REFRESH_MS = 3000;

export interface RunTimelineView {
  timeline: Timeline;
  /** O log foi lido (inteiro, pelas paginas) ao menos uma vez. */
  loaded: boolean;
  /** A leitura falhou e nada foi lido ainda. */
  failed: boolean;
}

/**
 * A linha do tempo de uma execucao, so lida: o log inteiro pelas paginas, a partir do cursor, sem abrir o stream (a
 * leitura da thread nao e o detalhe da execucao ao vivo). Enquanto a execucao anda (`active`) o log e relido a cada 3 s, e
 * uma execucao que muda de status (`status`) e relida na hora, para pegar o fim.
 */
export function useRunTimeline(runId: string, status: string, active: boolean): RunTimelineView {
  const [view, setView] = useState<RunTimelineView>({ timeline: emptyTimeline(), loaded: false, failed: false });
  const timelineRef = useRef<Timeline>(emptyTimeline());
  const aliveRef = useRef(true);
  const loadedRef = useRef(false);
  const lastStatus = useRef(status);

  const readAll = useCallback(async () => {
    for (;;) {
      const page = await listAgentRunUpdates(runId, timelineRef.current.cursor, PAGE_SIZE);
      if (!aliveRef.current) return;
      timelineRef.current = applyUpdates(timelineRef.current, page.items);
      if (page.items.length < PAGE_SIZE) break;
    }
    loadedRef.current = true;
    setView({ timeline: timelineRef.current, loaded: true, failed: false });
  }, [runId]);

  useEffect(() => {
    aliveRef.current = true;
    loadedRef.current = false;
    timelineRef.current = emptyTimeline();
    setView({ timeline: timelineRef.current, loaded: false, failed: false });
    readAll().catch(() => {
      if (aliveRef.current) setView((current) => ({ ...current, failed: !current.loaded }));
    });
    return () => {
      aliveRef.current = false;
    };
  }, [readAll]);

  useEffect(() => {
    if (lastStatus.current === status) return;
    lastStatus.current = status;
    if (loadedRef.current) void readAll().catch(() => {});
  }, [status, readAll]);

  useOpenAgentRefresh(active && view.loaded, readAll, REFRESH_MS);
  return view;
}
