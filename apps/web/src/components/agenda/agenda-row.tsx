import type { AgentTaskStatus, HumanTaskStatus, ProjectDto, TaskActor, TaskKind, TaskPriority, TaskStatus } from "@repo/contracts";
import Link from "next/link";
import type { CSSProperties } from "react";
import { ProjectMark } from "@/components/projects/project-line";
import { AgentStatusIcon } from "@/components/tasks/agent-status-icon";
import { TaskKindMark } from "@/components/tasks/task-kind-mark";
import { TaskPriorityMark } from "@/components/tasks/task-priority-mark";
import { TaskStatusGlyph, taskStatusName } from "@/components/tasks/task-status-glyph";
import { visibleRowTags } from "@/lib/tasks/card-text";
import { taskKindName } from "@/lib/tasks/task-facets";
import { useReadOnly } from "@/lib/session/read-only-store";
import styles from "./agenda.module.css";
import { type AgendaRowPosition, agendaRowStatus } from "./agenda-data";


export interface AgendaRowProps {
  title: string;
  /** Rótulos já formatados no fuso da timeline: "09:00" e "10:30". */
  start: string;
  end?: string | null;
  duration?: string | null;
  kind: TaskKind;
  actor: TaskActor;
  status?: TaskStatus | null;
  priority?: TaskPriority;
  project?: ProjectDto;
  position: AgendaRowPosition;
  /** O destino da linha inteira. Sem ele, a linha não navega. */
  href?: string;
  /** Quando a linha abre uma prévia em vez de navegar (as tarefas de exemplo). */
  onOpen?: () => void;
  /** Toque no glifo de status de uma tarefa de pessoa, com ou sem status: a tela abre a escolha. */
  onStatusClick?: (anchor: HTMLElement) => void;
  /** "Não realizado" ao lado do tipo, quando a pessoa anotou a falta. */
  missed?: boolean;
  /**
   * As tags ao lado do tipo. Só as duas primeiras cabem e o resto vira `+N`;
   * a fileira encolhe antes do nome do tipo e some no fio da direita quando o
   * espaço aperta, para não encostar na prioridade, no status e no projeto.
   */
  tags?: readonly string[];
  /** Nome da animação de view transition, para a linha deslizar quando a lista muda. */
  viewTransitionName?: string;
}

/**
 * A linha da Agenda no desenho do livro-razão: o horário numa coluna à esquerda,
 * um fio vertical, e o conteúdo em dois andares. O primeiro leva o título e a
 * duração; o segundo, o tipo (ícone e nome) e, na ponta direita, prioridade,
 * status e projeto. O resto da linha abre o destino; o glifo de status é um
 * botão próprio, para o toque não abrir o compromisso por engano.
 */
export function AgendaRow({
  title, start, end, duration, kind, actor, status, priority, project, position,
  href, onOpen, onStatusClick, missed, tags, viewTransitionName,
}: AgendaRowProps) {
  const isAgent = actor === "agent";
  const shown = agendaRowStatus(actor, status);
  const humanStatus = shown as HumanTaskStatus | null;
  const agentStatus = shown as AgentTaskStatus;
  const readOnly = useReadOnly();
  // O glifo de qualquer tarefa de pessoa abre a escolha de status; o de agente e a sessão somente leitura não mudam status.
  const editable = !isAgent && !readOnly && onStatusClick !== undefined;
  const { visible: visibleTags, hidden: hiddenTags } = visibleRowTags(tags ?? [], 2);

  const heading = href ? (
    <Link href={href} className={styles.entryLink}>{title}</Link>
  ) : onOpen ? (
    <button type="button" className={styles.entryTitleButton} onClick={onOpen}>{title}</button>
  ) : (
    title
  );

  const statusGlyph = isAgent ? (
    <AgentStatusIcon status={agentStatus} size={16} />
  ) : (
    <TaskStatusGlyph actor="human" status={humanStatus} size={17} />
  );
  const statusName = isAgent
    ? taskStatusName("agent", agentStatus)
    : taskStatusName("human", humanStatus);

  return (
    <article
      className={styles.entry}
      data-kind={kind}
      data-actor={actor}
      data-time-position={position}
      data-missed={missed || undefined}
      style={viewTransitionName ? ({ "--vt": viewTransitionName } as CSSProperties) : undefined}
    >
      <span className={styles.entryTime}>
        <strong>{start}</strong>
        <span>{end ?? ""}</span>
      </span>
      <span className={styles.entryDivider} aria-hidden />
      <span className={styles.entryBody}>
        <span className={styles.entryTop}>
          <h3 className={styles.entryTitle}>{heading}</h3>
          {duration ? <span className={styles.entryDuration}>{duration}</span> : null}
        </span>
        <span className={styles.entryBottom}>
          <span className={styles.entryKind}>
            <TaskKindMark kind={kind} showCode={false} size={13} />
            <span className={styles.entryKindLabel} aria-hidden>{taskKindName(kind)}</span>
            {missed ? <span className={styles.missed}>Não realizado</span> : null}
            {visibleTags.length > 0 ? (
              <span className={styles.entryTags} data-agenda-tags>
                {visibleTags.map((tag) => (
                  <span key={tag} className={styles.entryTag}>#{tag}</span>
                ))}
                {hiddenTags > 0 ? <span className={styles.entryTagMore}>+{hiddenTags}</span> : null}
              </span>
            ) : null}
          </span>
          <span className={styles.entryMarks}>
            {priority && priority !== "low" ? <TaskPriorityMark priority={priority} /> : null}
            {editable ? (
              <button
                type="button"
                className={styles.entryStatusButton}
                aria-label={`${statusName}. Mudar status de “${title}”`}
                aria-haspopup="dialog"
                onClick={(event) => onStatusClick?.(event.currentTarget)}
              >
                {statusGlyph}
              </button>
            ) : (
              <span className={styles.entryStatus}>{statusGlyph}</span>
            )}
            {project ? <ProjectMark project={project} labelled /> : null}
          </span>
        </span>
      </span>
    </article>
  );
}
