import type { AgentRunStatus } from "@repo/contracts";
import { agentRunStatusName } from "@/lib/agent-runs/run-list";
import styles from "./run-parts.module.css";

/**
 * O ícone quadrado do status da execução, o do protótipo: ponto na fila (círculo vazio enquanto espera um serviço de
 * fora), quadrado que pulsa rodando, visto sólido ao concluir, exclamação na falha e cruz ao cancelar. A cor sai do
 * `data-status`; o nome fica no `aria-label` (o texto ao lado, quando há, é o mesmo).
 */
export function RunStatusIcon({ status, phase, size = 16, decorative = false }: { status: AgentRunStatus; phase?: string | null; size?: number; decorative?: boolean }) {
  const awaiting = status === "queued" && phase === "awaiting_transcription";
  return (
    <svg
      className={styles.statusIcon}
      data-status={status}
      data-phase={phase ?? undefined}
      width={size}
      height={size}
      viewBox="0 0 20 20"
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : agentRunStatusName(status)}
      aria-hidden={decorative || undefined}
    >
      <rect data-part={status === "succeeded" ? "solid" : undefined} x="1" y="1" width="18" height="18" rx="5" />
      {awaiting ? <circle cx="10" cy="10" r="3" /> : null}
      {status === "queued" && !awaiting ? <circle data-part="dot" cx="10" cy="10" r="1.75" /> : null}
      {status === "running" ? <rect data-part="pulse" x="6" y="6" width="8" height="8" rx="1.5" /> : null}
      {status === "succeeded" ? <path data-part="tick" d="m6.2 10.2 2.6 2.6 5-5.4" /> : null}
      {status === "failed" ? (
        <>
          <path d="M10 5.8v5" />
          <circle data-part="dot" cx="10" cy="14.1" r="1.05" />
        </>
      ) : null}
      {status === "cancelled" ? <path d="m6.8 6.8 6.4 6.4M13.2 6.8l-6.4 6.4" /> : null}
    </svg>
  );
}
