import { COMPACTION_TRIGGER_LABELS, compactionLine } from "@repo/contracts/agent-runs";
import { externalWriteText } from "@repo/contracts/external-writes";
import { formatCacheExpiry, formatCachePercent, formatCacheTokens, formatUsd } from "@/lib/agent-chat/cache-format";
import type { Timeline, TimelineEntry } from "@/lib/agent-runs/timeline";
import styles from "./agent-runs.module.css";

const NOTICES = {
  lease_expired: "O processo que rodava a execução parou. Ela volta para a fila.",
  retry: "Nova tentativa depois de uma falha.",
  resumed: "Execução retomada de onde parou.",
} as const;

const TOOL_STATES = { running: "em andamento", done: "concluída", failed: "com erro" } as const;
const STEP_STATES = { running: "em andamento", done: "concluído", failed: "com erro" } as const;
const DESTINATIONS: Record<string, string> = { query: "consulta", write: "escrita", config: "configuração", agent: "agente geral" };

const seconds = (ms: number | null) => (ms === null ? null : `${(ms / 1000).toFixed(1).replace(".", ",")} s`);

function Row({ entry }: { entry: Exclude<TimelineEntry, { kind: "message" }> }) {
  if (entry.kind === "tool") {
    return (
      <li className={styles.step} data-state={entry.state}>
        <span className={styles.stepDot} aria-hidden />
        <span className={styles.stepBody}><span className={styles.stepName}>{entry.name}</span></span>
        <span className={styles.stepState}>{TOOL_STATES[entry.state]}</span>
      </li>
    );
  }
  if (entry.kind === "step") {
    return (
      <li className={styles.step} data-state={entry.state}>
        <span className={styles.stepDot} aria-hidden />
        <span className={styles.stepBody}>
          <span className={styles.stepName}>{entry.agent || entry.stepId}</span>
          <span className={styles.stepDetail}>{entry.label}{entry.errorCode ? ` (${entry.errorCode})` : ""}</span>
        </span>
        <span className={styles.stepState}>{STEP_STATES[entry.state]}</span>
      </li>
    );
  }
  if (entry.kind === "routing") {
    const confidence = entry.confidence === null ? null : `${Math.round(entry.confidence * 100)}% de certeza`;
    return (
      <li className={styles.step} data-state="done">
        <span className={styles.stepDot} aria-hidden />
        <span className={styles.stepBody}>
          <span className={styles.stepName}>Roteamento</span>
          <span className={styles.stepDetail}>{[`Destino: ${DESTINATIONS[entry.destination] ?? entry.destination}`, confidence, entry.model].filter(Boolean).join(" · ")}</span>
        </span>
        <span className={styles.stepState}>{seconds(entry.latencyMs)}</span>
      </li>
    );
  }
  if (entry.kind === "voice") {
    return (
      <li className={styles.step} data-state="done">
        <span className={styles.stepDot} aria-hidden />
        <span className={styles.stepBody}>
          <span className={styles.stepName}>Fala entendida</span>
          <span className={styles.stepDetail}>{[entry.command, entry.model].filter(Boolean).join(" · ")}</span>
        </span>
        <span className={styles.stepState}>{seconds(entry.latencyMs)}</span>
      </li>
    );
  }
  if (entry.kind === "write") {
    const { title, summary } = externalWriteText(entry.write);
    const { outcome } = entry.write;
    return (
      <li className={styles.step} data-state={outcome === "done" || outcome === "failed" ? outcome : "waiting"}>
        <span className={styles.stepDot} aria-hidden />
        <span className={styles.stepBody}>
          <span className={styles.stepName}>{title}</span>
          <span className={styles.stepDetail}>{summary}</span>
        </span>
      </li>
    );
  }
  if (entry.kind === "compaction") {
    return (
      <li className={styles.step} data-state="done">
        <span className={styles.stepDot} aria-hidden />
        <span className={styles.stepBody}>
          <span className={styles.stepName}>{compactionLine(entry.tokensBefore, entry.tokensAfter)}</span>
          <span className={styles.stepDetail}>{COMPACTION_TRIGGER_LABELS[entry.trigger]}</span>
        </span>
      </li>
    );
  }
  if (entry.kind === "round") {
    const hit = entry.inputTokens > 0 ? formatCachePercent(entry.cacheReadTokens / entry.inputTokens) : "0%";
    const uncached = Math.max(0, entry.inputTokens - entry.cacheReadTokens - entry.cacheWriteTokens);
    const expiry = formatCacheExpiry(
      {
        expiresAt: entry.cacheExpiresAt ?? undefined,
        ttlSeconds: entry.cacheTtlSeconds ?? undefined,
        ttlKind: entry.cacheTtlKind ?? undefined,
      },
      Date.now(),
      false,
    );
    const details = [
      entry.model,
      entry.cacheReadTokens > 0 ? `cache ${formatCacheTokens(entry.cacheReadTokens)} (${hit})` : null,
      entry.cacheWriteTokens > 0 ? `gravado ${formatCacheTokens(entry.cacheWriteTokens)}${entry.cacheWrite1hTokens > 0 ? " (1h)" : ""}` : null,
      `${formatCacheTokens(uncached)} novos`,
      `${formatCacheTokens(entry.outputTokens)} saída`,
      entry.cacheSavingsUsd !== null ? `economia ${formatUsd(entry.cacheSavingsUsd, true)}` : null,
      entry.cacheTtlKind ? expiry.text : null,
      entry.afterCompaction ? "após compactação" : null,
    ].filter(Boolean).join(" · ");
    return (
      <li className={styles.step} data-state="done">
        <span className={styles.stepDot} aria-hidden />
        <span className={styles.stepBody}>
          <span className={styles.stepName}>Rodada {entry.round}</span>
          <span className={styles.stepDetail}>{details}</span>
        </span>
        {entry.costUsd !== null && entry.costUsd > 0 ? <span className={styles.stepState}>{formatUsd(entry.costUsd)}</span> : null}
      </li>
    );
  }
  return <li className={styles.aside}>{NOTICES[entry.notice]}</li>;
}

/** Quantas linhas o processo tem: o número da aba. */
export function processCount(timeline: Pick<Timeline, "entries">): number {
  return timeline.entries.filter((entry) => entry.kind !== "message").length;
}

/**
 * O processo da execução: o que o agente fez além de falar, na ordem em que aconteceu. Ferramentas chamadas, passos do
 * pedido, a decisão do roteador, a fala entendida e os avisos (o processo caiu, tentou de novo, retomou).
 */
export function RunProcess({ timeline }: { timeline: Timeline }) {
  const rows = timeline.entries.flatMap((entry) => (entry.kind === "message" ? [] : [entry]));
  if (rows.length === 0) return <p className={styles.aside}>Nenhuma etapa registrada ainda.</p>;
  return (
    <ul className={styles.steps} aria-label="Processo da execução">
      {rows.map((entry) => <Row key={`${entry.kind}-${entry.seq}`} entry={entry} />)}
    </ul>
  );
}
