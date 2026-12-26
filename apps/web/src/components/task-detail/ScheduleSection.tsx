"use client";

import type { Schedule } from "@repo/contracts";
import { nextRuns, sameSchedule, scheduleError, scheduleLabel, scheduleProblem } from "@repo/timeline";
import { useState } from "react";
import { DetailFact, DetailFacts, DetailMessage, DetailSection } from "@/components/detail/detail-parts";
import { editStyles as edit } from "@/components/edit/edit-parts";
import { editedSchedule } from "@/lib/tasks/scheduled-task";
import { momentLabel } from "@/lib/tasks/task-read-model";
import { scheduledTaskFailure } from "./scheduled-task-failure";
import { ScheduleFields } from "./ScheduleFields";
import { browserTimeZone } from "./task-recurrence-draft";
import fields from "./task-edit-recurrence.module.css";
import detail from "./task-detail.module.css";

interface ScheduleSectionProps {
  schedule: Schedule;
  now: Date;
  /** A tarefa aguarda ativação: não há próxima execução a mostrar. */
  awaitingActivation?: boolean;
  /** Grava o agendamento novo. A falha vira o aviso, e o editor fica aberto. */
  onSave: (next: Schedule) => Promise<void>;
}

/** A seção "Agendamento" do detalhe: a regra, as próximas três execuções e o editor, que abre no lugar. */
export function ScheduleSection({ schedule, now, awaitingActivation = false, onSave }: ScheduleSectionProps) {
  const [draft, setDraft] = useState<Schedule | null>(null);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // O que não mudou não é validado de novo: o de uma vez pode já ter passado.
  const problem = draft && !sameSchedule(draft, schedule) ? scheduleProblem(draft, now) : null;

  function close() {
    setDraft(null);
    setFailure(null);
  }

  async function save(next: Schedule) {
    if (sameSchedule(next, schedule)) return close();
    setSaving(true);
    setFailure(null);
    try {
      await onSave(next);
      close();
    } catch (cause) {
      setFailure(scheduledTaskFailure(cause, "edit"));
    }
    setSaving(false);
  }

  return (
    <DetailSection title="Agendamento" labelId="scheduled-rule">
      <ScheduleFacts schedule={draft ?? schedule} now={now} blocked={problem !== null} awaitingActivation={awaitingActivation} />
      {draft === null ? (
        <div className={fields.actions}>
          <button type="button" className={edit.textAction} onClick={() => setDraft(schedule)}>Alterar agendamento</button>
        </div>
      ) : (
        <>
          <ScheduleFields
            value={draft}
            error={problem}
            // Com a gravação a caminho não muda: o sucesso fecha o editor e a mudança se perderia.
            onChange={(patch) => {
              if (!saving) setDraft((current) => current && editedSchedule(schedule, current, patch, browserTimeZone()));
            }}
          />
          {failure ? <DetailMessage alert>{failure}</DetailMessage> : null}
          <div className={fields.actions}>
            <button type="button" className={edit.textAction} disabled={saving} onClick={close}>Cancelar</button>
            <button type="button" className={edit.textAction} disabled={saving || problem !== null} onClick={() => void save(draft)}>
              Salvar agendamento
            </button>
          </div>
        </>
      )}
    </DetailSection>
  );
}

/**
 * A regra em uma linha e as próximas três execuções. `blocked` é o agendamento que não dá para salvar: a frase da regra
 * continua (quando ele está completo), mas não há execução a prometer. `awaitingActivation` é a tarefa que aguarda ativação: só a regra.
 */
export function ScheduleFacts({ schedule, now, blocked = false, awaitingActivation = false }: { schedule: Schedule; now: Date; blocked?: boolean; awaitingActivation?: boolean }) {
  const [next, ...later] = blocked || awaitingActivation ? [] : nextRuns(schedule, now, 3);

  return (
    <DetailFacts label="Agendamento">
      <DetailFact label="Quando">{scheduleError(schedule) ? "Agendamento incompleto" : scheduleLabel(schedule)}</DetailFact>
      {awaitingActivation ? null : <DetailFact label="Próxima execução">{next ? momentLabel(next.toISOString()) : "nenhuma"}</DetailFact>}
      {later.length > 0 ? (
        <DetailFact label="Depois">
          <span className={detail.stack}>
            {later.map((run) => (
              <span key={run.toISOString()} className={detail.sub}>{momentLabel(run.toISOString())}</span>
            ))}
          </span>
        </DetailFact>
      ) : null}
    </DetailFacts>
  );
}
