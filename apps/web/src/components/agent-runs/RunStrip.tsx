"use client";

import type { AgentRunDto } from "@repo/contracts";
import Link from "next/link";
import { useState } from "react";
import { runPhase, runTitle } from "@/lib/agent-runs/run-extras";
import { agentRunStatusName } from "@/lib/agent-runs/run-list";
import { RunKindMark } from "./RunKindMark";
import { RunStatusIcon } from "./RunStatusIcon";
import styles from "./run-parts.module.css";

/**
 * A faixa "Em andamento": as execuções que ainda não terminaram, uma linha cada (o tipo, o título, o estado), com
 * "Ocultar" para a pessoa recolher a lista sem perder a contagem. Não aparece quando nada anda.
 */
export function RunStrip({ runs, userId }: { runs: readonly AgentRunDto[]; userId: string }) {
  const [collapsed, setCollapsed] = useState(false);
  if (runs.length === 0) return null;
  return (
    <section className={styles.strip} aria-label="Execuções em andamento">
      <div className={styles.stripHead}>
        <span className={styles.stripTitle}>
          <span className={styles.liveDot} aria-hidden />
          Em andamento
          <span className={styles.stripCount}>{runs.length}</span>
        </span>
        <button type="button" aria-expanded={!collapsed} onClick={() => setCollapsed((value) => !value)}>{collapsed ? "Mostrar" : "Ocultar"}</button>
      </div>
      {collapsed ? null : (
        <ul className={styles.drawerList}>
          {runs.map((run) => (
            <li key={run.id}>
              <Link href={`/${userId}/execucoes/${run.id}`} className={styles.stripRow}>
                <RunKindMark kind={run.kind} size={15} />
                <span className={styles.stripRowTitle}>{runTitle(run)}</span>
                <span className={styles.stripRowState} data-status={run.status}>
                  {agentRunStatusName(run.status)}
                  <RunStatusIcon status={run.status} phase={runPhase(run)} size={15} decorative />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
