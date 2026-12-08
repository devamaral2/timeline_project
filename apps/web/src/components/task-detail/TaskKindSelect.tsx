"use client";

import type { HumanTaskKind } from "@repo/contracts";
import { EditCaret, EditSelect, editStyles as edit } from "@/components/edit/edit-parts";
import { TaskKindMark } from "@/components/tasks/task-kind-mark";
import { visualForItemType } from "@/components/tasks/task-visuals";

/** Os tipos de tarefa de pessoa, na ordem do quadro Tipos. */
const KINDS: HumanTaskKind[] = ["common", "meal", "sleep", "training"];

export type TaskFormKind = HumanTaskKind | "cron";

interface TaskKindSelectProps {
  value: TaskFormKind;
  /** A criação também oferece a tarefa agendada; a edição de uma tarefa de pessoa, não. */
  scheduled?: boolean;
  /** Enquanto o formulário grava: trocar de tipo o desmontaria, e um segundo Salvar criaria outra tarefa. */
  disabled?: boolean;
  onChange: (kind: TaskFormKind) => void;
}

/** A pílula do tipo no topo do formulário de tarefa. */
export function TaskKindSelect({ value, scheduled = false, disabled = false, onChange }: TaskKindSelectProps) {
  const options: { value: TaskFormKind; label: string }[] = KINDS.map((kind) => ({ value: kind, label: visualForItemType(kind).label }));
  if (scheduled) options.push({ value: "cron", label: "Agendada" });

  return (
    <EditSelect<TaskFormKind> id="task-kind" label="Tipo" pill value={value} options={options} disabled={disabled} onChange={onChange}>
      <span className={edit.kindBox}><TaskKindMark kind={value} size={16} /></span>
      <EditCaret />
    </EditSelect>
  );
}
