import type { HumanTaskStatus } from "@repo/contracts";
import type { AgentStatus } from "@/lib/tasks/agent-card";
import { AgentStatusIcon } from "./agent-status-icon";
import { agentStatusAccessibleName } from "./agent-status-names";
import { humanStatusNames, REFERENCE_STATUS_NAME } from "./human-status-names";
import styles from "./task-glyphs.module.css";

type HumanStatusOrNone = HumanTaskStatus | null;

export type TaskStatusGlyphProps =
  | { actor: "human"; status: HumanStatusOrNone; size?: number; className?: string }
  | { actor: "agent"; status: AgentStatus; size?: number; className?: string };

/** O nome que um leitor de tela anuncia para o glifo. */
export function taskStatusName(actor: "human" | "agent", status: HumanStatusOrNone | AgentStatus): string {
  if (actor === "agent") return agentStatusAccessibleName(status as AgentStatus);
  if (status === null) return REFERENCE_STATUS_NAME;
  return humanStatusNames[status as HumanTaskStatus];
}

/**
 * O glifo do status. O de pessoa nao tem moldura nem fundo, e a cor sai do `data-status` no CSS: Em aberto e o circulo com um
 * ponto no centro; Reservada, o marcador; Feito, o visto; Cancelada, o X (os tres soltos, sem circulo); a tarefa sem status
 * (`null`) e o ponto azul "Sem status". O de agente e o icone quadrado (`AgentStatusIcon`), nos mesmos lugares em que o de
 * pessoa seria desenhado.
 */
export function TaskStatusGlyph(props: TaskStatusGlyphProps) {
  if (props.actor === "agent") return <AgentStatusIcon status={props.status} size={props.size} className={props.className} />;
  const { status, size = 22, className } = props;
  const label = taskStatusName("human", status);
  const dataStatus = status ?? "reference";

  return (
    <svg
      role="img"
      aria-label={label}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={dataStatus === "done" || dataStatus === "cancel" ? 2 : 1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      data-status={dataStatus}
      data-actor="human"
      className={className ?? styles.statusGlyph}
    >
      {dataStatus === "reference" ? <circle cx="12" cy="12" r="4.5" fill="currentColor" stroke="none" /> : null}
      {dataStatus === "todo" ? (
        <>
          <circle cx="12" cy="12" r="9" />
          <circle cx="12" cy="12" r="2.4" fill="currentColor" stroke="none" />
        </>
      ) : null}
      {dataStatus === "reserved" ? <path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z" /> : null}
      {dataStatus === "done" ? <path d="M20 6 9 17l-5-5" /> : null}
      {dataStatus === "cancel" ? (
        <>
          <path d="M18 6 6 18" />
          <path d="m6 6 12 12" />
        </>
      ) : null}
    </svg>
  );
}
