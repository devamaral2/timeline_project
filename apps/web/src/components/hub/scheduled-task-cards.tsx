"use client";

import type { RequestScheduledTaskDto } from "@repo/contracts";
import { Clock } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { scheduledThreadHref } from "@/components/agent-runs/scheduled/scheduled-routes";
import { agentStatusNames } from "@/components/tasks/agent-status-names";
import { useActivateScheduledTask } from "@/components/tasks/use-activate-scheduled-task";
import styles from "@/components/shell/shell.module.css";

interface ScheduledTaskCardsProps {
  tasks: readonly RequestScheduledTaskDto[];
  /** Sem ele, o cartão não leva à thread da tarefa. */
  userId?: string;
  onOpen?: () => void;
}

/**
 * O cartão do chat para cada tarefa agendada que a resposta criou. A criada pelo agente aguarda ativação (ADR 0081): o
 * cartão diz isso, não promete execução e tem o botão "Ativar".
 */
export function ScheduledTaskCards({ tasks, userId, onOpen }: ScheduledTaskCardsProps) {
  if (tasks.length === 0) return null;
  return (
    <ul className={styles.chatEntities} aria-label="Tarefas agendadas desta resposta">
      {tasks.map((task) => <ScheduledTaskCard key={task.id} task={task} userId={userId} onOpen={onOpen} />)}
    </ul>
  );
}

function ScheduledTaskCard({ task, userId, onOpen }: { task: RequestScheduledTaskDto; userId?: string; onOpen?: () => void }) {
  const [activated, setActivated] = useState(false);
  const activation = useActivateScheduledTask(task.id, () => setActivated(true));
  const waiting = task.awaitingActivation && !activated;
  const label = waiting ? agentStatusNames.awaiting_activation : activated ? "Tarefa agendada ativada" : "Tarefa agendada criada";
  const content = (
    <>
      <span className={styles.chatEntityMark} aria-hidden>
        <Clock />
      </span>
      <span className={styles.chatEntityText}>
        <span className={styles.chatEntityChange} data-waiting={waiting ? "true" : undefined}>{label}</span>
        <span className={styles.chatEntityName}>{task.name}</span>
      </span>
    </>
  );
  return (
    <li>
      <div className={styles.chatScheduled}>
        {userId ? (
          <Link href={scheduledThreadHref(userId, task.id)} className={styles.chatEntityRow} onClick={onOpen}>{content}</Link>
        ) : (
          <span className={styles.chatEntityRow}>{content}</span>
        )}
        {waiting ? (
          <button type="button" className={styles.chatActivate} disabled={activation.activating} onClick={() => void activation.activate()}>
            {activation.activating ? "Ativando…" : "Ativar"}
          </button>
        ) : null}
      </div>
      {activation.failure ? <p className={styles.chatActivateFailure} role="alert">{activation.failure}</p> : null}
    </li>
  );
}
