"use client";

import type { KeyboardEvent, ReactNode } from "react";
import styles from "./status-tabs.module.css";

/** A cor que a aba de destino toma enquanto uma linha chega a ela: a da acao do gesto. */
export type StatusTabTone = "success" | "warning" | "destructive" | "muted";

export interface StatusTab<K extends string> {
  key: K;
  /** O nome da aba; so a aberta o escreve, as outras o dizem ao leitor de tela. */
  name: string;
  icon: ReactNode;
  count: number;
}

export const statusTabId = (idPrefix: string, key: string): string => `${idPrefix}-aba-${key}`;
export const statusPanelId = (idPrefix: string, key: string): string => `${idPrefix}-painel-${key}`;

/**
 * A faixa de abas por status de Tarefas e por situacao de Execucoes (spec "Deslizar com paradas"): a aba do sistema, com um
 * fio embaixo da faixa e um fio de 2 px sob a aberta, sem pilula e sem fundo. Cada aba mostra o glifo e a contagem; so a aberta
 * escreve o nome. Uma aba aberta por vez. As setas trocam de aba; quem usa desenha o painel com `statusPanelId`.
 */
export function StatusTabs<K extends string>({ label, idPrefix, tabs, value, onChange, landing }: {
  label: string;
  idPrefix: string;
  tabs: readonly StatusTab<K>[];
  value: K;
  onChange: (key: K) => void;
  /** A aba para onde uma linha esta indo, e a cor da acao. */
  landing?: { key: K; tone: StatusTabTone } | null;
}) {
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    const index = tabs.findIndex((tab) => tab.key === value);
    const next = event.key === "Home" ? tabs[0] : event.key === "End" ? tabs[tabs.length - 1] : step === 0 ? undefined : tabs[(index + step + tabs.length) % tabs.length];
    if (!next) return;
    event.preventDefault();
    onChange(next.key);
    document.getElementById(statusTabId(idPrefix, next.key))?.focus();
  }

  return (
    <div className={styles.tabs} role="tablist" aria-label={label} onKeyDown={onKeyDown}>
      {tabs.map((tab) => {
        const open = tab.key === value;
        return (
          <button
            key={tab.key}
            type="button"
            role="tab"
            id={statusTabId(idPrefix, tab.key)}
            aria-selected={open}
            aria-controls={statusPanelId(idPrefix, tab.key)}
            aria-label={`${tab.name}, ${tab.count}`}
            tabIndex={open ? 0 : -1}
            className={styles.tab}
            data-landing={landing?.key === tab.key ? landing.tone : undefined}
            onClick={() => onChange(tab.key)}
          >
            <span className={styles.icon} aria-hidden>{tab.icon}</span>
            {open ? <span aria-hidden>{tab.name}</span> : null}
            <span className={styles.count} aria-hidden>{tab.count}</span>
          </button>
        );
      })}
    </div>
  );
}
