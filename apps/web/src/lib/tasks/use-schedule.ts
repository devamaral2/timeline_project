"use client";

import type { Schedule } from "@repo/contracts";
import { defaultSchedule } from "@repo/timeline";
import { useCallback, useEffect, useState } from "react";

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

/** O que estava guardado sobre o padrão; o fuso é o do aparelho, também para o que foi guardado sem fuso. */
function read(taskId: string): Schedule {
  const fallback = defaultSchedule(new Date(), Intl.DateTimeFormat().resolvedOptions().timeZone);
  try {
    const stored = window.localStorage.getItem(keyOf(taskId));
    return stored ? { ...fallback, ...(JSON.parse(stored) as Partial<Schedule>) } : fallback;
  } catch {
    return fallback;
  }
}
