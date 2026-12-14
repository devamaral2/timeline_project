"use client";

import type { ProjectDto, ThreadDto } from "@repo/contracts";
import Link from "next/link";
import { ProjectLine } from "@/components/projects/project-line";
import { agentRunStatusName } from "@/lib/agent-runs/run-list";
import { whenLabel } from "@/lib/notes/notes-model";
import { type SwipeAction, swipeTarget, threadTitle } from "@/lib/threads/thread-groups";
import { RunStatusIcon } from "../agent-runs/RunStatusIcon";
import parts from "../agent-runs/run-parts.module.css";
import { ScheduledStatusIcon } from "./ScheduledStatusIcon";
import { SwipeRow } from "./SwipeRow";
import styles from "./threads.module.css";

/**
 * O status da linha, na ponta direita: o nome e, colado na borda, o icone. Sem nenhuma execucao, a agendada (de uma vez ou a
 * rotina) mostra "Agendada" com o relogio apagado; com execucao, vale o status dela, tambem enquanto o agendamento segue preso
 * a thread (a de uma vez que esta rodando).
 */
function RowStatus({ thread }: { thread: ThreadDto }) {
  const { status, schedule } = thread;
  if (schedule && status === null) {
    return (
      <span className={styles.scheduledStatus}>
        Agendada
        <ScheduledStatusIcon size={18} />
      </span>
    );
  }
  if (!status) return null;
  return (
    <span className={parts.rowStatus} data-status={status}>
      {agentRunStatusName(status)}
      <RunStatusIcon status={status} phase={thread.phase} size={18} decorative />
    </span>
  );
}

/**
 * Uma thread da lista, em duas linhas e sem icone na frente (a aba ja diz a situacao): o titulo e, na ponta direita, o status
 * da ultima execucao; embaixo, o projeto e depois a data. A linha toda leva ao detalhe da thread e desliza (`SwipeRow`): para a
 * direita finaliza, para a esquerda reserva (e volta a Aguardando revisao quando ja esta no destino). A rotina nao desliza.
 */
export function ThreadRow({ thread, userId, project, now, onSwipe, onSwipeChange, onSwipeLeave }: {
  thread: ThreadDto;
  userId: string;
  project?: ProjectDto;
  now: Date | null;
  /** Ao soltar numa parada: a tela grava a situacao. */
  onSwipe: (thread: ThreadDto, action: SwipeAction) => void;
  /** A linha passou a mostrar a situacao nova e, depois, terminou de sair. */
  onSwipeChange?: (thread: ThreadDto, action: SwipeAction) => void;
  onSwipeLeave?: (thread: ThreadDto, action: SwipeAction) => void;
}) {
  const when = now ? whenLabel(thread.updatedAt, now) : "";
  return (
    <SwipeRow
      toRight={swipeTarget(thread, "right")}
      toLeft={swipeTarget(thread, "left")}
      onCommit={(action) => onSwipe(thread, action)}
      onChange={(action) => onSwipeChange?.(thread, action)}
      onLeave={(action) => onSwipeLeave?.(thread, action)}
      data-situation={thread.situation}
    >
      <Link href={`/${userId}/execucoes/threads/${encodeURIComponent(thread.id)}`} className={styles.threadLink} draggable={false}>
        <span className={styles.threadHead}>
          <span className={styles.threadTitle} data-part="title">{threadTitle(thread)}</span>
          <RowStatus thread={thread} />
        </span>
        <span className={styles.threadMeta}>
          {project ? <ProjectLine project={project} markFirst /> : null}
          <span className={parts.when}>{when}</span>
        </span>
      </Link>
    </SwipeRow>
  );
}
