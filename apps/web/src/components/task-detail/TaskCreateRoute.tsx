"use client";

import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { scheduledThreadHref } from "@/components/agent-runs/scheduled/scheduled-routes";
import { useMotionRouter } from "@/components/shell/navigation-motion";
import { ScheduledTaskCreateView } from "./ScheduledTaskCreateView";
import { TaskEditView } from "./TaskEditView";
import type { TaskDraft } from "./task-draft";

/**
 * A criação de tarefa, na rota `/tarefas/nova`: o formulário da edição, vazio.
 * `?nome=` põe o título. O tipo "Agendada" troca para o formulário da tarefa
 * agendada, e título, texto e projeto passam de um para o outro. Salvar e
 * Descartar voltam para a tela de onde a pessoa veio; sem histórico (a rota
 * aberta direto), vão para a agenda. A tarefa agendada criada abre o detalhe dela
 * na área das execuções (`/execucoes/threads/<id>`: a tarefa agendada é uma thread).
 */
export function TaskCreateRoute({ userId }: { userId: string }) {
  const router = useMotionRouter();
  const initialName = useSearchParams().get("nome") ?? "";
  const [draft, setDraft] = useState<Partial<TaskDraft>>({ name: initialName });
  const [scheduled, setScheduled] = useState(false);
  const leave = () => {
    if (window.history.length > 1) router.back();
    else router.replace(`/${userId}`);
  };

  if (scheduled) {
    return (
      <ScheduledTaskCreateView
        initial={{ name: draft.name ?? "", description: draft.description ?? "", project: draft.project ?? null }}
        onHumanKind={(kind, carry) => {
          setDraft((current) => ({ ...current, ...carry, kind }));
          setScheduled(false);
        }}
        onCreated={(taskId) => router.replace(scheduledThreadHref(userId, taskId))}
        onLeave={leave}
      />
    );
  }

  return (
    <TaskEditView
      initial={draft}
      onSchedule={(current) => {
        setDraft(current);
        setScheduled(true);
      }}
      onLeave={leave}
    />
  );
}
