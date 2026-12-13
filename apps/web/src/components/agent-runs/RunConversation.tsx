import type { Timeline } from "@/lib/agent-runs/timeline";
import styles from "./agent-runs.module.css";

/**
 * A conversa da execução, só as falas: o pedido da pessoa e as respostas do agente. As ferramentas, os passos e os
 * avisos são o processo (`RunProcess`). O texto que o agente ainda escreve aparece no fim, com o cursor, e some quando
 * a mensagem dele chega. `prompt` entra quando o log não traz a fala da pessoa (a execução abriu por fora do chat).
 */
export function RunConversation({ timeline, prompt }: { timeline: Timeline; prompt?: string }) {
  const messages = timeline.entries.flatMap((entry) => (entry.kind === "message" ? [entry] : []));
  const asked = messages.some((message) => message.role === "user");
  return (
    <ol className={styles.conversation} aria-label="Conversa da execução">
      {!asked && prompt ? (
        <li className={styles.turn} data-role="user">
          <span className={styles.turnRole}>Pedido</span>
          <p className={styles.turnText}>{prompt}</p>
        </li>
      ) : null}
      {messages.map((entry) => (
        <li key={entry.seq} className={styles.turn} data-role={entry.role}>
          <span className={styles.turnRole}>{entry.role === "user" ? "Pedido" : "Agente"}</span>
          <p className={styles.turnText}>{entry.text}</p>
        </li>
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
