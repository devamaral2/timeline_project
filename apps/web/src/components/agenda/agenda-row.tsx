import type { ProjectDto, TaskKind, TaskPriority, TaskStatus } from "@repo/contracts";
import Link from "next/link";
import type { CSSProperties } from "react";
import { ProjectMark } from "@/components/projects/project-line";
import { TaskKindMark } from "@/components/tasks/task-kind-mark";
import { TaskPriorityMark } from "@/components/tasks/task-priority-mark";
import { TaskStatusGlyph } from "@/components/tasks/task-status-glyph";
import { taskKindName } from "@/lib/tasks/task-facets";
import styles from "./agenda.module.css";
import type { AgendaRowPosition } from "./agenda-data";


export interface AgendaRowProps {
  title: string;
  /** Rótulos já formatados no fuso da timeline: "09:00" e "10:30". */
  start: string;
  end?: string | null;
  duration?: string | null;
  kind: TaskKind;
  status?: TaskStatus | null;
  priority?: TaskPriority;
  project?: ProjectDto;
  position: AgendaRowPosition;
  /** O destino da linha inteira. Sem ele, a linha não navega. */
  href?: string;
  /** Quando a linha abre uma prévia em vez de navegar (as tarefas de exemplo). */
  onOpen?: () => void;
  /** "Não realizado" ao lado da duração, quando a pessoa anotou a falta. */
  missed?: boolean;
  /** As tags da linha; quebram de linha quando não cabem. */
  tags?: readonly string[];
  /** Nome da animação de view transition, para a linha deslizar quando a lista muda. */
  viewTransitionName?: string;
}

/**
 * A linha da Agenda no desenho do livro-razão (ADR 0047, prancha Cards): o horário numa coluna à esquerda (início em
 * negrito, fim embaixo), um fio vertical e o mesmo cartão da lista de tarefas. A primeira linha leva o título e, na ponta,
 * o nome do tipo e o ícone dele; a segunda, o projeto, a duração no lugar do quando e as tags e, na ponta direita, o glifo de
 * status e a prioridade. O glifo de status é só um desenho: o status muda pelos gestos (`SwipeRow`) e pelo detalhe.
 */
export function AgendaRow({
  title, start, end, duration, kind, status, priority, project, position,
  href, onOpen, missed, tags, viewTransitionName,
}: AgendaRowProps) {
  const humanStatus = status ?? null;

  const heading = href ? (
    <Link href={href} className={styles.entryLink} draggable={false}>{title}</Link>
  ) : onOpen ? (
    <button type="button" className={styles.entryTitleButton} onClick={onOpen}>{title}</button>
  ) : (
    title
  );

  return (
    <article
      className={styles.entry}
      data-kind={kind}
      data-actor="human"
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
          <span className={styles.entryKind}>
            {taskKindName(kind)}
            <TaskKindMark kind={kind} showCode={false} />
          </span>
        </span>
        <span className={styles.entryBottom}>
          <span className={styles.entryFacts}>
            {project ? (
              <span className={styles.entryProject}>
                <ProjectMark project={project} size={14} />
                {project.name}
              </span>
            ) : null}
            {duration ? (
              <>
                {project ? <span className={styles.entryDot} aria-hidden>·</span> : null}
                <span className={styles.entryDuration}>{duration}</span>
              </>
            ) : null}
            {missed ? <span className={styles.missed}>Não realizado</span> : null}
            {(tags ?? []).map((tag) => (
              <span key={tag} className={styles.entryTag}>#{tag}</span>
            ))}
          </span>
          <span className={styles.entryMarks}>
            <TaskStatusGlyph actor="human" status={humanStatus} size={18} />
            {priority ? <TaskPriorityMark priority={priority} /> : null}
          </span>
        </span>
      </span>
    </article>
  );
}
