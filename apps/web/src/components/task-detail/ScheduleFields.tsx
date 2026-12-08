"use client";

import type { Schedule, ScheduleFrequency, ScheduleMode } from "@repo/contracts";
import { EditSelect, editStyles as edit } from "@/components/edit/edit-parts";
import { DatePicker, TimePicker } from "@/components/edit/pickers";
import controls from "@/components/ui/controls.module.css";
import { switchedSchedule } from "@/lib/tasks/scheduled-task";
import { EditField } from "./EditField";
import fields from "./task-edit-recurrence.module.css";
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

interface ScheduleFieldsProps {
  value: Schedule;
  /** O que impede o agendamento de ser salvo; aparece embaixo dos campos. */
  error: string | null;
  onChange: (patch: Partial<Schedule>) => void;
}

/** Os campos do agendamento: uma vez, repetir ou expressão cron. */
export function ScheduleFields({ value, error, onChange }: ScheduleFieldsProps) {
  return (
    <div className={fields.editor}>
      {/* biome-ignore lint/a11y/useSemanticElements: o <fieldset> traz borda, margem e legenda do navegador; o grupo só agrupa para o leitor de tela. */}
      <div role="group" aria-label="Tipo de agendamento" className={controls.chips}>
        {MODES.map((mode) => (
          <button key={mode.value} type="button" className={controls.pill} aria-pressed={value.mode === mode.value} onClick={() => onChange(switchedSchedule(value, { mode: mode.value }))}>
            {mode.label}
          </button>
        ))}
      </div>

      {value.mode === "repeat" ? <RepeatFields value={value} onChange={onChange} /> : null}

      {value.mode === "once" ? (
        <EditField id="schedule-date" label="Data">
          <DatePicker id="schedule-date" label="Data" placeholder="Escolher o dia" value={value.date} onChange={(date) => onChange({ date })} />
        </EditField>
      ) : null}

      {value.mode === "cron" ? (
        <EditField id="schedule-expression" label="Expressão cron">
          <input
            id="schedule-expression"
            className={`${edit.control} ${styles.expression}`}
            value={value.expression}
            spellCheck={false}
            autoCapitalize="none"
            autoComplete="off"
            aria-describedby="schedule-expression-help"
            onChange={(event) => onChange({ expression: event.target.value })}
          />
          <p id="schedule-expression-help" className={edit.hint}>minuto · hora · dia · mês · dia da semana. Ex.: 0 7 * * 1-5</p>
        </EditField>
      ) : (
        <EditField id="schedule-time" label="Hora">
          <TimePicker id="schedule-time" label="Hora" value={value.time} onChange={(time) => onChange({ time })} />
        </EditField>
      )}

      {error ? <p role="alert" className={edit.error}>{error}</p> : null}
    </div>
  );
}

function RepeatFields({ value, onChange }: { value: Schedule; onChange: (patch: Partial<Schedule>) => void }) {
  const frequency = FREQUENCIES.find((entry) => entry.value === value.frequency);
  return (
    <>
      <EditField id="schedule-frequency" label="Frequência">
        <EditSelect<ScheduleFrequency>
          id="schedule-frequency"
          label="Frequência"
          control
          value={value.frequency}
          options={FREQUENCIES}
          onChange={(next) => onChange(switchedSchedule(value, { frequency: next }))}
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
            value={value.interval}
            onChange={(event) => onChange({ interval: Number(event.target.value) })}
          />
          <span className={fields.unit}>{frequency?.unit[value.interval === 1 ? 0 : 1]}</span>
        </div>
      </EditField>

      {value.frequency === "weekly" ? (
        <div className={fields.field}>
          <span id="schedule-weekdays" className={fields.label}>Dias da semana</span>
          {/* biome-ignore lint/a11y/useSemanticElements: o <fieldset> traz borda, margem e legenda do navegador; o grupo só agrupa para o leitor de tela. */}
          <div role="group" aria-labelledby="schedule-weekdays" className={fields.days}>
            {WEEKDAYS.map((day, bit) => (
              <button
                key={day.name}
                type="button"
                aria-label={day.name}
                aria-pressed={(value.weekdays & (1 << bit)) !== 0}
                className={fields.day}
                onClick={() => onChange({ weekdays: value.weekdays ^ (1 << bit) })}
              >
                {day.letter}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {value.frequency === "monthly" ? (
        <EditField id="schedule-month-day" label="Dia do mês">
          <input
            id="schedule-month-day"
            type="number"
            inputMode="numeric"
            min={1}
            max={31}
            className={edit.control}
            value={value.monthDay}
            onChange={(event) => onChange({ monthDay: Number(event.target.value) })}
          />
        </EditField>
      ) : null}
    </>
  );
}
