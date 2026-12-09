"use client";

import type { AgentProfileName, CreateScheduledTaskInput, ProjectDto, Schedule } from "@repo/contracts";
import { sameSchedule, scheduleProblem } from "@repo/timeline";
import { type ReactNode, useRef, useState } from "react";
import { DetailFrame, DetailMessage, DetailSection } from "@/components/detail/detail-parts";
import { EditBar, EditFieldSection, EditFooter, editStyles as edit } from "@/components/edit/edit-parts";
import { ProjectField } from "@/components/projects/ProjectField";
import { editedSchedule } from "@/lib/tasks/scheduled-task";
import { useNow } from "@/lib/tasks/use-now";
import { ScheduledAgentField, useAgentOptions } from "./ScheduledAgentField";
import { ScheduleFields } from "./ScheduleFields";
import { ScheduleFacts } from "./ScheduleSection";
import { browserTimeZone } from "./task-recurrence-draft";

/** O que a pessoa já tinha preenchido, e que passa de um formulário de criação ao outro. */
export interface NewTaskCarry {
  name: string;
  description: string;
  project: ProjectDto | null;
}

interface ScheduledTaskFormProps {
  /** O título da tela. */
  title: string;
  initial: NewTaskCarry;
  initialSchedule: Schedule;
  /** Na edição, o perfil de agente gravado: sem tocar no seletor, ele continua o mesmo (a edição por inteiro o substitui). */
  initialAgent?: AgentProfileName;
  /** Na edição, o agendamento gravado: enquanto não muda, não é validado de novo (o de uma vez pode já ter passado). */
  saved?: Schedule;
  /** O que fica acima do nome: o tipo da tarefa. `saving` é a gravação a caminho. */
  kindControl: (carry: NewTaskCarry, saving: boolean) => ReactNode;
  /** Grava. A falha vira a frase de `failureMessage`, e o que foi digitado fica. */
  onSubmit: (input: CreateScheduledTaskInput) => Promise<void>;
  failureMessage: (cause: unknown) => string;
  onLeave: () => void;
}

/** O formulário da tarefa agendada: nome, instrução para a IA, projeto e agendamento, com a regra e as próximas execuções. */
export function ScheduledTaskForm({ title, initial, initialSchedule, initialAgent, saved, kindControl, onSubmit, failureMessage, onLeave }: ScheduledTaskFormProps) {
  const [carry, setCarry] = useState(initial);
  const [schedule, setSchedule] = useState(initialSchedule);
  const [agent, setAgent] = useState(initialAgent);
  const agentOptions = useAgentOptions();
  const [errors, setErrors] = useState<{ name?: string; description?: string }>({});
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const busy = useRef(false);
  const lastSent = useRef<string | null>(null);
  const now = useNow() ?? new Date();
  const problemAt = (moment: Date) => (saved && sameSchedule(schedule, saved) ? null : scheduleProblem(schedule, moment));
  const problem = problemAt(now);

  // Com a gravação a caminho os campos não mudam: o que fosse digitado agora ficaria fora do que foi enviado.
  const change = (patch: Partial<NewTaskCarry>) => {
    if (!busy.current) setCarry((current) => ({ ...current, ...patch }));
  };
  const changeSchedule = (patch: Partial<Schedule>) => {
    if (busy.current) return;
    setSchedule((current) => (saved ? editedSchedule(saved, current, patch, browserTimeZone()) : { ...current, ...patch }));
  };

  async function save() {
    if (busy.current) return;
    const name = carry.name.trim();
    const description = carry.description.trim();
    const problems = {
      ...(name ? {} : { name: "Dê um nome à tarefa agendada." }),
      ...(description ? {} : { description: "Escreva a instrução para a IA." }),
    };
    setErrors(problems);
    const input = { name, description, ...(carry.project ? { projectId: carry.project.id } : {}), ...(agent ? { agent } : {}), schedule };
    // O corpo já enviado vai de novo mesmo com o horário passado: se a resposta se perdeu, a chave a devolve.
    const repeated = lastSent.current === JSON.stringify(input);
    // O problema do agendamento já está na tela, sob os campos dele.
    if (Object.keys(problems).length > 0 || (!repeated && problemAt(new Date()))) return;
    lastSent.current = JSON.stringify(input);

    busy.current = true;
    setSaving(true);
    setFailure(null);
    try {
      await onSubmit(input);
    } catch (cause) {
      busy.current = false;
      setSaving(false);
      setFailure(failureMessage(cause));
    }
  }

  return (
    <DetailFrame
      type="cron"
      edit
      leadLabel="Resumo da tarefa"
      bodyLabel="Conteúdo da tarefa"
      lead={
        <>
          <EditBar>{title}</EditBar>
          <div className={edit.summary}>
            <div className={edit.summaryRow}>{kindControl(carry, saving)}</div>
            <input
              id="task-name"
              type="text"
              aria-label="Título"
              placeholder="Título da tarefa"
              autoComplete="off"
              maxLength={200}
              className={edit.titleInput}
              value={carry.name}
              aria-invalid={errors.name ? true : undefined}
              aria-describedby={errors.name ? "task-name-error" : undefined}
              onChange={(event) => change({ name: event.target.value })}
            />
            {errors.name ? <p id="task-name-error" className={edit.error}>{errors.name}</p> : null}
          </div>
        </>
      }
    >
      <form
        className={edit.form}
        aria-label="Campos da tarefa"
        noValidate
        onSubmit={(submit) => {
          submit.preventDefault();
          void save();
        }}
      >
        <EditFieldSection title="Instrução" labelId="scheduled-instruction">
          <textarea
            id="scheduled-instruction-field"
            aria-labelledby="scheduled-instruction"
            aria-invalid={errors.description ? true : undefined}
            aria-describedby={errors.description ? "scheduled-instruction-error" : undefined}
            placeholder="O que a IA faz a cada execução"
            maxLength={4000}
            className={edit.textarea}
            rows={4}
            value={carry.description}
            onChange={(event) => change({ description: event.target.value })}
          />
          {errors.description ? <p id="scheduled-instruction-error" className={edit.error}>{errors.description}</p> : null}
        </EditFieldSection>
        <DetailSection title="Agendamento" labelId="scheduled-rule">
          <ScheduleFields value={schedule} error={problem} onChange={changeSchedule} />
          <ScheduleFacts schedule={schedule} now={now} blocked={problem !== null} />
        </DetailSection>
        <DetailSection title="Informações" labelId="scheduled-info">
          <div className={edit.rows}>
            <ProjectField project={carry.project ?? undefined} onPick={(project) => change({ project })} />
            <ScheduledAgentField options={agentOptions} value={agent} disabled={saving} onChange={(next) => { if (!busy.current) setAgent(next); }} />
          </div>
        </DetailSection>
        {failure ? <DetailMessage alert>{failure}</DetailMessage> : null}
        <EditFooter saving={saving} onDiscard={onLeave} />
      </form>
    </DetailFrame>
  );
}
