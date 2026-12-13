"use client";

import type { ReactNode } from "react";
import styles from "./agent-runs.module.css";

export interface Pane {
  id: string;
  label: string;
  /** O número ao lado do nome (as etapas do processo). */
  count?: number;
}

/**
 * As abas "Conversa | Processo" do assistente e do detalhe da execução. Só uma aba mostra o conteúdo por vez, e as
 * setas movem entre elas, como num `tablist` de verdade. `idPrefix` liga cada aba ao painel (`aria-controls`).
 */
export function PaneTabs({ panes, current, onChange, idPrefix, label }: { panes: readonly Pane[]; current: string; onChange: (id: string) => void; idPrefix: string; label: string }) {
  return (
    <div className={styles.tabs} role="tablist" aria-label={label}>
      {panes.map((pane, index) => (
        <button
          key={pane.id}
          type="button"
          role="tab"
          id={`${idPrefix}-tab-${pane.id}`}
          aria-selected={current === pane.id}
          aria-controls={`${idPrefix}-panel-${pane.id}`}
          tabIndex={current === pane.id ? 0 : -1}
          className={styles.tab}
          onClick={() => onChange(pane.id)}
          onKeyDown={(event) => {
            if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
            const next = panes[(index + (event.key === "ArrowRight" ? 1 : panes.length - 1)) % panes.length];
            onChange(next.id);
            document.getElementById(`${idPrefix}-tab-${next.id}`)?.focus();
          }}
        >
          {pane.label}
          {pane.count ? <span className={styles.tabCount}>{pane.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function PanePanel({ id, idPrefix, current, children }: { id: string; idPrefix: string; current: string; children: ReactNode }) {
  return (
    <div role="tabpanel" id={`${idPrefix}-panel-${id}`} aria-labelledby={`${idPrefix}-tab-${id}`} hidden={current !== id} className={styles.panel}>
      {current === id ? children : null}
    </div>
  );
}
