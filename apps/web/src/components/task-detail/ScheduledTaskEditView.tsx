"use client";

import type { CreateScheduledTaskInput, Schedule, TaskCardDto } from "@repo/contracts";
import { agendaRefreshEvent } from "@/components/agenda/agenda-refresh";
import { TaskKindMark } from "@/components/tasks/task-kind-mark";
import { updateScheduledTask } from "@/lib/api/scheduled-tasks";
import { scheduledTaskFailure } from "./scheduled-task-failure";
import { ScheduledTaskForm } from "./ScheduledTaskForm";

interface ScheduledTaskEditViewProps {
  task: Pick<TaskCardDto, "id" | "name" | "description" | "project">;
  schedule: Schedule;
  /** Volta para a leitura, depois de salvar ou de descartar. */
  onLeave: () => void;
}

/** A edição da tarefa agendada: o formulário da criação, com o que está gravado. */
export function ScheduledTaskEditView({ task, schedule, onLeave }: ScheduledTaskEditViewProps) {
  async function update(input: CreateScheduledTaskInput) {
    await updateScheduledTask(task.id, input);
    window.dispatchEvent(new Event(agendaRefreshEvent));
    onLeave();
  }

  return (
    <ScheduledTaskForm
      title="Editar tarefa"
      initial={{ name: task.name, description: task.description, project: task.project }}
      initialSchedule={schedule}
      saved={schedule}
      kindControl={() => <TaskKindMark kind="cron" tone="brand" />}
      onSubmit={update}
      failureMessage={(cause) => scheduledTaskFailure(cause, "edit")}
      onLeave={onLeave}
    />
  );
}
