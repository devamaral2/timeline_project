"use client";

import type { ThreadKind, ThreadSituation } from "@repo/contracts";
import { Circle, CircleCheck, Clock, Eye, type LucideIcon } from "lucide-react";
import { TaskChoice } from "@/components/task-detail/TaskChoice";
import detail from "@/components/task-detail/task-detail.module.css";
import { type SituationChoice, situationChoiceOf, situationChoices, situationFromChoice } from "@/lib/threads/thread-detail";

const ICONS: Record<SituationChoice, LucideIcon> = { awaiting_review: Eye, reserved: Clock, finished: CircleCheck, none: Circle };

/**
 * A situacao da thread (ADR 0045) no mesmo seletor do status da tarefa (`TaskChoice`): Aguardar revisao, Reservar, Finalizar
 * e Sem marcacao (na rotina, Padrao (Rotinas)). Quem decide e a thread, nao cada execucao. Escolher a que ja esta nao grava
 * nada (`TaskChoice`); `onChoose` recebe o que gravar, com `null` para limpar.
 */
export function ThreadSituationChoice({ situation, kind, disabled, onChoose }: {
  situation: ThreadSituation | null;
  kind: ThreadKind;
  disabled?: boolean;
  onChoose: (next: ReturnType<typeof situationFromChoice>) => void;
}) {
  const value = situationChoiceOf(situation);
  const options = situationChoices(kind);
  const current = options.find((option) => option.value === value) ?? options[options.length - 1];
  const glyph = (choice: SituationChoice) => {
    const Icon = ICONS[choice];
    return <Icon size={18} aria-hidden />;
  };
  return (
    <TaskChoice<SituationChoice>
      value={value}
      ariaLabel={`Situação: ${current.current}. Trocar situação da thread`}
      listLabel="Situação da thread"
      disabled={disabled}
      options={options.map((option) => ({ value: option.value, label: option.label, icon: glyph(option.value) }))}
      trigger={
        <>
          <span aria-hidden className={detail.glyph}>{glyph(value)}</span>
          {current.current}
        </>
      }
      onChange={(next) => onChoose(situationFromChoice(next))}
    />
  );
}
