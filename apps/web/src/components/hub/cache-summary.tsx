"use client";

import type { TurnCacheSummaryDto } from "@repo/contracts";
import { ChevronRight } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { type CacheMetricRow, formatCacheLine, formatCacheMetricsRows } from "@/lib/agent-chat/cache-format";
import styles from "./cache-summary.module.css";

/** Atualiza o relogio uma vez por segundo apenas enquanto houver um prazo futuro para contar. */
export function useCacheClock(expiresAt: string | undefined, active: boolean): number {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    setNowMs(Date.now());
    if (!active || !expiresAt) return;
    const targetMs = Date.parse(expiresAt);
    if (Number.isNaN(targetMs) || targetMs <= Date.now()) return;
    const timer = setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      if (current >= targetMs) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [active, expiresAt]);

  return nowMs;
}

interface MetricCardProps {
  title: string;
  ariaLabel: string;
  rows: readonly CacheMetricRow[];
}

/** Card em grade de duas colunas usado para "Dados gerais" e "Cache da consulta" na aba Processo. */
export function MetricCard({ title, ariaLabel, rows }: MetricCardProps) {
  return (
    <section className={styles.cacheDetails} aria-label={ariaLabel}>
      <div className={styles.cacheHeader}>
        <span className={styles.cacheTitle}>{title}</span>
      </div>
      <dl className={styles.cacheGrid}>
        {rows.map((row) => (
          <div key={row.label} className={styles.cacheItem}>
            <dt>{row.label}</dt>
            <dd title={row.value}>{row.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

interface CacheDetailsProps {
  cache: TurnCacheSummaryDto;
  live?: boolean;
  /** Comeca aberta (testes, telas que querem a grade direto); por padrao a gaveta vem fechada, so com o resumo. */
  defaultOpen?: boolean;
}

/**
 * O cache da consulta como gaveta na aba Processo: fechada, uma linha com o estado, o que ficou em cache, a economia e
 * a expiracao; aberta, todos os dados em grade. O estado e local ao turno, entao a atualizacao do pedido nao a fecha.
 */
export function CacheDetails({ cache, live = false, defaultOpen = false }: CacheDetailsProps) {
  const [open, setOpen] = useState(defaultOpen);
  const nowMs = useCacheClock(cache.expiresAt, live);
  const panelId = useId();

  return (
    <section className={styles.cacheDetails} aria-label="Detalhes do cache da consulta" data-open={open}>
      <button
        type="button"
        className={styles.cacheToggle}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((current) => !current)}
      >
        <span className={styles.cacheToggleText}>
          <span className={styles.cacheTitle}>Cache da consulta</span>
          <span className={styles.cacheLine}>{formatCacheLine(cache, nowMs, live)}</span>
        </span>
        <ChevronRight className={styles.cacheChevron} aria-hidden />
      </button>
      {open ? (
        <dl id={panelId} className={`${styles.cacheGrid} ${styles.cacheDrawerGrid}`}>
          {formatCacheMetricsRows(cache, nowMs, live).map((row) => (
            <div key={row.label} className={styles.cacheItem}>
              <dt>{row.label}</dt>
              <dd title={row.value}>{row.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </section>
  );
}
