"use client";

import type { TaskDto, TaskPriority, HumanTaskStatus } from "@repo/contracts";
import { TaskKindMark } from "@/components/tasks/task-kind-mark";
import { TaskPriorityMark, taskPriorityLabels } from "@/components/tasks/task-priority-mark";
import { TaskStatusGlyph, taskStatusName } from "@/components/tasks/task-status-glyph";
import { choiceOfStatus, type StatusChoice, statusChoiceOptions, statusOfChoice } from "@/lib/tasks/task-read-model";
import { useReadOnly } from "@/lib/session/read-only-store";
import { TaskChoice } from "./TaskChoice";
import styles from "./task-detail.module.css";

/** A ordem das prioridades no seletor: da mais alta para a mais baixa. */
const PRIORITY_ORDER: TaskPriority[] = ["urgent", "high", "medium", "low"];

interface TaskDetailHeaderProps {
  task: TaskDto;
  busy: boolean;
  onStatusChange: (status: HumanTaskStatus | null) => void;
  onPriorityChange: (priority: TaskPriority) => void;
}

/**
 * O topo da tarefa: o código do tipo, o título, e o status e a prioridade.
 * Tarefa de pessoa troca os dois aqui, sem entrar em edição. Tarefa de agente
 * só mostra o status, solto na ponta direita; não mostra prioridade: quem
 * executa é o agente, e a API recusa a edição dele. Na tarefa de pessoa o status
 * fica no começo da linha e a prioridade na ponta direita, sem a moldura da
 * pílula. Tarefa "Sem status" (de referência) mostra só o status, para a escolha dos cinco
 * levá-la a Em aberto e às outras; a prioridade não faz sentido num compromisso.
 */
export function TaskDetailHeader({ task, busy, onStatusChange, onPriorityChange }: TaskDetailHeaderProps) {
  const readOnly = useReadOnly();
  return (
    <header className={styles.header}>
      <TaskKindMark kind={task.kind} tone="brand" />
      <h1 className={styles.title}>{task.name}</h1>
      <div className={styles.chips}>
        {readOnly ? (
          <span className={`${styles.agentStatus} ${styles.staticStatus}`}>
            <span aria-hidden className={styles.glyph}><TaskStatusGlyph actor="human" status={(task.status ?? null) as HumanTaskStatus | null} size={18} /></span>
            {taskStatusName("human", (task.status ?? null) as HumanTaskStatus | null)}
          </span>
        ) : (
          <HumanStatus task={task} busy={busy} onChange={onStatusChange} />
        )}
        {task.status == null ? null : (
        <div className={styles.priority}>
          {readOnly ? (
            <span className={styles.agentStatus}>
              <span aria-hidden className={styles.glyph}><TaskPriorityMark priority={task.priority} /></span>
              {taskPriorityLabels[task.priority]}
            </span>
          ) : (
            <PriorityChoice task={task} busy={busy} onChange={onPriorityChange} />
          )}
        </div>
        )}
      </div>
    </header>
  );
}

function HumanStatus({ task, busy, onChange }: { task: TaskDto; busy: boolean; onChange: (status: HumanTaskStatus | null) => void }) {
  const status = (task.status ?? null) as HumanTaskStatus | null;
  const label = taskStatusName("human", status);
  return (
    <TaskChoice<StatusChoice>
      value={choiceOfStatus(status)}
      ariaLabel={`Status: ${label}. Trocar status de ${task.name}`}
      listLabel="Status da tarefa"
      disabled={busy}
      options={statusChoiceOptions(task).map((value) => ({
        value,
        label: taskStatusName("human", statusOfChoice(value)),
        icon: <TaskStatusGlyph actor="human" status={statusOfChoice(value)} size={18} />,
      }))}
      trigger={
        <>
          <span aria-hidden className={styles.glyph}><TaskStatusGlyph actor="human" status={status} size={18} /></span>
          {label}
        </>
      }
      onChange={(value) => onChange(statusOfChoice(value))}
    />
  );
}

function PriorityChoice({ task, busy, onChange }: { task: TaskDto; busy: boolean; onChange: (priority: TaskPriority) => void }) {
  const label = taskPriorityLabels[task.priority];
  return (
    <TaskChoice<TaskPriority>
      value={task.priority}
      ariaLabel={`Prioridade: ${label}. Trocar prioridade de ${task.name}`}
      listLabel="Prioridade da tarefa"
      disabled={busy}
      options={PRIORITY_ORDER.map((value) => ({ value, label: taskPriorityLabels[value], icon: <TaskPriorityMark priority={value} /> }))}
      trigger={
        <>
          <span aria-hidden className={styles.glyph}><TaskPriorityMark priority={task.priority} /></span>
          {label}
        </>
      }
      onChange={onChange}
    />
  );
}
