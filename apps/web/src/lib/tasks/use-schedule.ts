"use client";

import { useCallback, useEffect, useState } from "react";
import { defaultSchedule, type Schedule } from "./scheduled-task";

/**
 * Prévia: o agendamento fica no `localStorage` deste navegador, porque a API ainda não o guarda. `null` antes de
 * montar, e para quem não é tarefa agendada (`taskId` nulo).
 */
export function useSchedule(taskId: string | null): [Schedule | null, (next: Schedule) => void] {
  const [schedule, setSchedule] = useState<Schedule | null>(null);

  useEffect(() => {
    setSchedule(taskId ? read(taskId) : null);
  }, [taskId]);

  const save = useCallback(
    (next: Schedule) => {
      setSchedule(next);
      if (!taskId) return;
      try {
        window.localStorage.setItem(keyOf(taskId), JSON.stringify(next));
      } catch {
        // Sem armazenamento (navegação privada), a escolha vale só até sair da tela.
      }
    },
    [taskId],
  );

  return [schedule, save];
}

function keyOf(taskId: string): string {
  return `scheduled-task:${taskId}`;
}

function read(taskId: string): Schedule {
  const fallback = defaultSchedule(new Date());
  try {
    const stored = window.localStorage.getItem(keyOf(taskId));
    return stored ? { ...fallback, ...(JSON.parse(stored) as Partial<Schedule>) } : fallback;
  } catch {
    return fallback;
  }
}
