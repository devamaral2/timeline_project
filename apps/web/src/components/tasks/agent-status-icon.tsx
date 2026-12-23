import type { AgentStatus } from "@/lib/tasks/agent-card";
import { agentStatusAccessibleName } from "./agent-status-names";
import styles from "./agent-status-icon.module.css";

export interface AgentStatusIconProps {
  status: AgentStatus;
  /** Lado em pixels; o desenho é sempre o da grade de 20. */
  size?: number;
  className?: string;
  /** O nome anunciado, quando o tipo chama o status por outro nome (a tarefa agendada). */
  label?: string;
}

/** O desenho de dentro de cada status, centrado em (10, 10) na grade de 20. */
function Inside({ status }: { status: AgentStatus }) {
  switch (status) {
    case "awaiting_activation":
      return <path d="M7.8 6.8v6.4M12.2 6.8v6.4" />;
    case "queued":
      return <circle data-part="dot" cx="10" cy="10" r="1.75" />;
    case "preparing":
      return null;
    case "running":
      return <rect data-part="pulse" x="6" y="6" width="8" height="8" rx="1.5" />;
    case "waiting":
      return (
        <>
          <circle data-part="dot" cx="6" cy="10" r="1.2" />
          <circle data-part="dot" cx="10" cy="10" r="1.2" />
          <circle data-part="dot" cx="14" cy="10" r="1.2" />
        </>
      );
    case "completed":
      return <path data-part="tick" d="m6.2 10.2 2.6 2.6 5-5.4" />;
    case "interrupted":
      return <path d="M6.5 10h7" />;
    case "failed":
      return (
        <>
          <path d="M10 5.8v5" />
          <circle data-part="dot" cx="10" cy="14.1" r="1.05" />
        </>
      );
    case "cancelled":
      return <path d="m6.8 6.8 6.4 6.4M13.2 6.8l-6.4 6.4" />;
  }
}

/** O contorno do quadrado: tracejado em `preparing`, cheio em `completed`. */
function Square({ status }: { status: AgentStatus }) {
  const part = status === "preparing" ? "dashed" : status === "completed" ? "solid" : undefined;
  return <rect data-part={part} x="1" y="1" width="18" height="18" rx="5" />;
}

/**
 * O ícone quadrado do status de agente: um SVG só, numa grade de 20, com um
 * quadrado de canto arredondado (18 de lado, raio 5, traço 1,6) e o desenho de
 * dentro centrado em (10, 10). A cor sai do `data-status` no CSS; o giro e o pulso
 * param quando o sistema pede menos movimento.
 */
export function AgentStatusIcon({ status, size = 20, className, label }: AgentStatusIconProps) {
  return (
    <svg
      role="img"
      aria-label={label ?? agentStatusAccessibleName(status)}
      width={size}
      height={size}
      viewBox="0 0 20 20"
      data-status={status}
      data-actor="agent"
      className={className ? `${styles.icon} ${className}` : styles.icon}
    >
      <Square status={status} />
      <Inside status={status} />
    </svg>
  );
}
