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
