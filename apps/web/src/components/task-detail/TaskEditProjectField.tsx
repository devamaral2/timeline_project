"use client";

import { ProjectField } from "@/components/projects/ProjectField";
import type { TaskDraft, TaskDraftField } from "./task-draft";

interface TaskEditProjectFieldProps {
  draft: TaskDraft;
  onChange: <K extends TaskDraftField>(field: K, value: TaskDraft[K]) => void;
}

/**
 * A linha "Projeto" de Informações, na criação e na edição da tarefa (`ProjectField`). A troca só mexe no rascunho: a
 * gravação fica para o Salvar, que manda `projectId` (e `null` para voltar a `diario`).
 */
export function TaskEditProjectField({ draft, onChange }: TaskEditProjectFieldProps) {
  return <ProjectField project={draft.project ?? undefined} onPick={(picked) => onChange("project", picked)} />;
}
