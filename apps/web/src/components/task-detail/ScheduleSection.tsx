"use client";

import type { Schedule, ScheduleFrequency, ScheduleMode } from "@repo/contracts";
import { nextRuns, scheduleError, scheduleLabel } from "@repo/timeline";
import { useState } from "react";
import { DetailFact, DetailFacts, DetailSection } from "@/components/detail/detail-parts";
import { EditSelect, editStyles as edit } from "@/components/edit/edit-parts";
import { DatePicker, TimePicker } from "@/components/edit/pickers";
import controls from "@/components/ui/controls.module.css";
import { momentLabel } from "@/lib/tasks/task-read-model";
import { EditField } from "./EditField";
import fields from "./task-edit-recurrence.module.css";
import detail from "./task-detail.module.css";
import styles from "./scheduled-task.module.css";

const MODES: { value: ScheduleMode; label: string }[] = [
  { value: "once", label: "Uma vez" },
  { value: "repeat", label: "Repetir" },
  { value: "cron", label: "Cron" },
];

const FREQUENCIES: { value: ScheduleFrequency; label: string; unit: [string, string] }[] = [
  { value: "hourly", label: "Por hora", unit: ["hora", "horas"] },
  { value: "daily", label: "Por dia", unit: ["dia", "dias"] },
  { value: "weekly", label: "Por semana", unit: ["semana", "semanas"] },
  { value: "monthly", label: "Por mês", unit: ["mês", "meses"] },
];

/** Bit 0 = domingo, como no editor da recorrência. */
const WEEKDAYS = [
  { letter: "D", name: "Domingo" },
  { letter: "S", name: "Segunda" },
  { letter: "T", name: "Terça" },
  { letter: "Q", name: "Quarta" },
  { letter: "Q", name: "Quinta" },
  { letter: "S", name: "Sexta" },
  { letter: "S", name: "Sábado" },
];

/** A seção "Agendamento": a regra em uma linha, as próximas três execuções e o editor, que abre no lugar. */
export function ScheduleSection({ schedule, now, onSave }: { schedule: Schedule; now: Date; onSave: (next: Schedule) => void }) {
  const [draft, setDraft] = useState<Schedule | null>(null);
  const shown = draft ?? schedule;
  const error = draft ? scheduleError(draft) : null;
  const [next, ...later] = nextRuns(shown, now, 3);

  function change(patch: Partial<Schedule>) {
    setDraft((current) => (current ? { ...current, ...patch } : current));
  }

  return (
    <DetailSection title="Agendamento" labelId="scheduled-rule">
      <DetailFacts label="Agendamento">
        <DetailFact label="Quando">{error ? "Agendamento incompleto" : scheduleLabel(shown)}</DetailFact>
        <DetailFact label="Próxima execução">{next ? momentLabel(next.toISOString()) : "nenhuma"}</DetailFact>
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

      {draft === null ? (
        <div className={fields.actions}>
          <button type="button" className={edit.textAction} onClick={() => setDraft(schedule)}>Alterar agendamento</button>
        </div>
      ) : (
        <div className={fields.editor}>
          {/* biome-ignore lint/a11y/useSemanticElements: o <fieldset> traz borda, margem e legenda do navegador; o grupo só agrupa para o leitor de tela. */}
          <div role="group" aria-label="Tipo de agendamento" className={controls.chips}>
            {MODES.map((mode) => (
              <button key={mode.value} type="button" className={controls.pill} aria-pressed={draft.mode === mode.value} onClick={() => change({ mode: mode.value })}>
                {mode.label}
              </button>
            ))}
          </div>

          {draft.mode === "repeat" ? <RepeatFields draft={draft} onChange={change} /> : null}

          {draft.mode === "once" ? (
            <EditField id="schedule-date" label="Data">
              <DatePicker id="schedule-date" label="Data" placeholder="Escolher o dia" value={draft.date} onChange={(date) => change({ date })} />
            </EditField>
          ) : null}

          {draft.mode === "cron" ? (
            <EditField id="schedule-expression" label="Expressão cron">
              <input
                id="schedule-expression"
                className={`${edit.control} ${styles.expression}`}
                value={draft.expression}
                spellCheck={false}
                autoCapitalize="none"
                autoComplete="off"
                aria-describedby="schedule-expression-help"
                onChange={(event) => change({ expression: event.target.value })}
              />
              <p id="schedule-expression-help" className={edit.hint}>minuto · hora · dia · mês · dia da semana. Ex.: 0 7 * * 1-5</p>
            </EditField>
          ) : (
            <EditField id="schedule-time" label="Hora">
              <TimePicker id="schedule-time" label="Hora" value={draft.time} onChange={(time) => change({ time })} />
            </EditField>
          )}

          {error ? <p role="alert" className={edit.error}>{error}</p> : null}
          <div className={fields.actions}>
            <button type="button" className={edit.textAction} onClick={() => setDraft(null)}>Cancelar</button>
            <button
              type="button"
              className={edit.textAction}
              disabled={error !== null}
              onClick={() => {
                onSave(draft);
                setDraft(null);
              }}
            >
              Salvar agendamento
            </button>
          </div>
        </div>
      )}
    </DetailSection>
  );
}

function RepeatFields({ draft, onChange }: { draft: Schedule; onChange: (patch: Partial<Schedule>) => void }) {
  const frequency = FREQUENCIES.find((entry) => entry.value === draft.frequency);
  return (
    <>
      <EditField id="schedule-frequency" label="Frequência">
        <EditSelect<ScheduleFrequency>
          id="schedule-frequency"
          label="Frequência"
          control
          value={draft.frequency}
          options={FREQUENCIES}
          onChange={(value) => onChange({ frequency: value })}
        />
      </EditField>

      <EditField id="schedule-interval" label="Repetir a cada">
        <div className={fields.intervalRow}>
          <input
            id="schedule-interval"
            type="number"
            inputMode="numeric"
            min={1}
            className={edit.control}
            value={draft.interval}
            onChange={(event) => onChange({ interval: Number(event.target.value) })}
          />
          <span className={fields.unit}>{frequency?.unit[draft.interval === 1 ? 0 : 1]}</span>
        </div>
      </EditField>

      {draft.frequency === "weekly" ? (
        <div className={fields.field}>
          <span id="schedule-weekdays" className={fields.label}>Dias da semana</span>
          {/* biome-ignore lint/a11y/useSemanticElements: o <fieldset> traz borda, margem e legenda do navegador; o grupo só agrupa para o leitor de tela. */}
          <div role="group" aria-labelledby="schedule-weekdays" className={fields.days}>
            {WEEKDAYS.map((day, bit) => (
              <button
                key={day.name}
                type="button"
                aria-label={day.name}
                aria-pressed={(draft.weekdays & (1 << bit)) !== 0}
                className={fields.day}
                onClick={() => onChange({ weekdays: draft.weekdays ^ (1 << bit) })}
              >
                {day.letter}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {draft.frequency === "monthly" ? (
        <EditField id="schedule-month-day" label="Dia do mês">
          <input
            id="schedule-month-day"
            type="number"
            inputMode="numeric"
            min={1}
            max={31}
            className={edit.control}
            value={draft.monthDay}
            onChange={(event) => onChange({ monthDay: Number(event.target.value) })}
          />
        </EditField>
      ) : null}
    </>
  );
}
