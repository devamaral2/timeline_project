import type { Timeline, TimelineEntry } from "@/lib/agent-runs/timeline";
import styles from "./agent-runs.module.css";

const NOTICES = {
  lease_expired: "O processo que rodava a execução parou. Ela volta para a fila.",
  retry: "Nova tentativa depois de uma falha.",
  resumed: "Execução retomada de onde parou.",
} as const;

const TOOL_STATES = { running: "em andamento", done: "concluída", failed: "com erro" } as const;

function Entry({ entry }: { entry: TimelineEntry }) {
  if (entry.kind === "message") {
    return (
      <li className={styles.turn} data-role={entry.role}>
        <span className={styles.turnRole}>{entry.role === "user" ? "Pedido" : "Agente"}</span>
        <p className={styles.turnText}>{entry.text}</p>
      </li>
    );
  }
  if (entry.kind === "tool") {
    return (
      <li className={styles.tool} data-state={entry.state}>
        <span>{entry.name}</span>
        <span className={styles.toolState}>{TOOL_STATES[entry.state]}</span>
      </li>
    );
  }
  return <li className={styles.aside}>{NOTICES[entry.notice]}</li>;
}

/**
 * A conversa da execução: o pedido, as respostas do agente, as ferramentas que ele chamou e os avisos. O texto que o
 * agente ainda escreve aparece no fim, com o cursor, e some quando a mensagem dele chega.
 */
export function RunConversation({ timeline }: { timeline: Timeline }) {
  return (
    <ol className={styles.conversation} aria-label="Conversa da execução">
      {timeline.entries.map((entry) => (
        <Entry key={entry.seq} entry={entry} />
      ))}
      {timeline.pending ? (
        <li className={styles.turn} data-role="assistant" data-draft>
          <span className={styles.turnRole}>Agente</span>
          <p className={styles.turnText}>{timeline.pending}</p>
        </li>
      ) : null}
    </ol>
  );
}
