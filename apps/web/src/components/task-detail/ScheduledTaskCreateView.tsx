"use client";

import type { CreateScheduledTaskInput, HumanTaskKind } from "@repo/contracts";
import { defaultSchedule } from "@repo/timeline";
import { useState } from "react";
import { agendaRefreshEvent } from "@/components/agenda/agenda-refresh";
import { newIdempotencyKey } from "@/lib/api/client-request";
import { createScheduledTask } from "@/lib/api/scheduled-tasks";
import { scheduledTaskFailure } from "./scheduled-task-failure";
import { type NewTaskCarry, ScheduledTaskForm } from "./ScheduledTaskForm";
import { TaskKindSelect } from "./TaskKindSelect";
import { browserTimeZone } from "./task-recurrence-draft";

interface ScheduledTaskCreateViewProps {
  initial: NewTaskCarry;
  /** Escolher um tipo de tarefa de pessoa volta ao formulário comum. */
  onHumanKind: (kind: HumanTaskKind, carry: NewTaskCarry) => void;
  /** A tarefa foi criada: abre o detalhe dela, na área das execuções. */
  onCreated: (taskId: string) => void;
  /** Volta para a tela de onde a pessoa veio, ao descartar. */
  onLeave: () => void;
}

/** A criação da tarefa agendada. */
export function ScheduledTaskCreateView({ initial, onHumanKind, onCreated, onLeave }: ScheduledTaskCreateViewProps) {
  // O fuso gravado é o do aparelho: "07:00" é 07:00 para quem criou.
  const [schedule] = useState(() => defaultSchedule(new Date(), browserTimeZone()));
  const [idempotencyKey] = useState(newIdempotencyKey);

  async function create(input: CreateScheduledTaskInput) {
    const taskId = await createScheduledTask(input, { idempotencyKey });
    window.dispatchEvent(new Event(agendaRefreshEvent));
    onCreated(taskId);
  }

  return (
    <ScheduledTaskForm
      title="Nova tarefa"
      initial={initial}
      initialSchedule={schedule}
      kindControl={(carry, saving) => (
        <TaskKindSelect value="cron" scheduled disabled={saving} onChange={(kind) => kind !== "cron" && onHumanKind(kind, carry)} />
      )}
      onSubmit={create}
      failureMessage={(cause) => scheduledTaskFailure(cause, "create")}
      onLeave={onLeave}
    />
  );
}
