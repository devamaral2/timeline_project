"use client";

import { useState } from "react";
import { scheduledTaskFailure } from "@/components/task-detail/scheduled-task-failure";
import { activateScheduledTask } from "@/lib/api/scheduled-tasks";

/**
 * O botão "Ativar" da tarefa agendada que aguarda ativação (ADR 0081), o mesmo na lista, no detalhe e no cartão do chat.
 * `onActivated` relê o que a tela mostra e não lança: a ativação já aconteceu.
 */
export function useActivateScheduledTask(taskId: string, onActivated: () => void | Promise<void>) {
  const [activating, setActivating] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function activate() {
    setActivating(true);
    setFailure(null);
    try {
      await activateScheduledTask(taskId);
    } catch (cause) {
      setFailure(scheduledTaskFailure(cause, "activate"));
      setActivating(false);
      return;
    }
    await onActivated();
    setActivating(false);
  }

  return { activate, activating, failure };
}
