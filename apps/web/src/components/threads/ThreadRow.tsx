"use client";

import type { ProjectDto, ThreadDto } from "@repo/contracts";
import Link from "next/link";
import { awaitingApprovalText } from "@/components/external-writes/external-writes";
import { ProjectLine } from "@/components/projects/project-line";
import { agentStatusNames } from "@/components/tasks/agent-status-names";
import { useActivateScheduledTask } from "@/components/tasks/use-activate-scheduled-task";
import { agentRunStatusName } from "@/lib/agent-runs/run-list";
import { whenLabel } from "@/lib/notes/notes-model";
import { localName } from "@/lib/tasks/local-chat";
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
 * direita finaliza, para a esquerda reserva (e volta a Aguardando revisao quando ja esta no destino). A rotina nao desliza. A
 * tarefa agendada que aguarda ativacao (ADR 0081) diz isso na segunda linha e tem o botao "Ativar", fora do link.
 */
export function ThreadRow({ thread, userId, project, now, approvals, onSwipe, onSwipeChange, onSwipeLeave, onActivated }: {
  thread: ThreadDto;
  userId: string;
  project?: ProjectDto;
  now: Date | null;
  /** Os pedidos de aprovacao da thread que esperam a pessoa (ADR 0095). */
  approvals: number;
  /** Ao soltar numa parada: a tela grava a situacao. */
  onSwipe: (thread: ThreadDto, action: SwipeAction) => void;
  /** A linha passou a mostrar a situacao nova e, depois, terminou de sair. */
  onSwipeChange?: (thread: ThreadDto, action: SwipeAction) => void;
  onSwipeLeave?: (thread: ThreadDto, action: SwipeAction) => void;
  /** A tarefa agendada foi ativada: a tela rele. */
  onActivated: (thread: ThreadDto) => void | Promise<void>;
}) {
  const when = now ? whenLabel(thread.updatedAt, now) : "";
  const waiting = thread.schedule?.awaitingActivation === true;
  const activation = useActivateScheduledTask(thread.id, () => onActivated(thread));
  return (
    <SwipeRow
      toRight={swipeTarget(thread, "right")}
      toLeft={swipeTarget(thread, "left")}
      onCommit={(action) => onSwipe(thread, action)}
      onChange={(action) => onSwipeChange?.(thread, action)}
      onLeave={(action) => onSwipeLeave?.(thread, action)}
      data-situation={thread.situation}
      after={activation.failure ? <p className={styles.activateFailure} role="alert">{activation.failure}</p> : undefined}
    >
      <Link href={`/${userId}/execucoes/threads/${encodeURIComponent(thread.id)}`} className={styles.threadLink} draggable={false}>
        <span className={styles.threadHead}>
          <span className={styles.threadTitle} data-part="title">{threadTitle(thread)}</span>
          {waiting ? null : <RowStatus thread={thread} />}
        </span>
        <span className={styles.threadMeta}>
          {waiting ? <span className={styles.waiting}>{agentStatusNames.awaiting_activation}</span> : null}
          {approvals > 0 ? <span className={styles.waiting}>{awaitingApprovalText(approvals)}</span> : null}
          {project ? <ProjectLine project={project} markFirst /> : null}
          {thread.local ? <span>{localName(thread.local)}</span> : null}
          <span className={parts.when}>{when}</span>
        </span>
      </Link>
      {waiting ? (
        <button type="button" className={styles.activate} aria-label={`Ativar ${threadTitle(thread)}`} disabled={activation.activating} onClick={() => void activation.activate()}>
          {activation.activating ? "Ativando…" : "Ativar"}
        </button>
      ) : null}
    </SwipeRow>
  );
}
