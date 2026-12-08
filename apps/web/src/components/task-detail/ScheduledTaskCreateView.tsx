"use client";

import type { HumanTaskKind, ProjectDto, Schedule } from "@repo/contracts";
import { defaultSchedule, scheduleProblem } from "@repo/timeline";
import { useRef, useState } from "react";
import { agendaRefreshEvent } from "@/components/agenda/agenda-refresh";
import { DetailFrame, DetailMessage, DetailSection } from "@/components/detail/detail-parts";
import { EditBar, EditFieldSection, EditFooter, editStyles as edit } from "@/components/edit/edit-parts";
import { ProjectField } from "@/components/projects/ProjectField";
import { ApiRequestError, newIdempotencyKey } from "@/lib/api/client-request";
import { createScheduledTask } from "@/lib/api/scheduled-tasks";
import { useNow } from "@/lib/tasks/use-now";
import { ScheduleFields } from "./ScheduleFields";
import { ScheduleFacts } from "./ScheduleSection";
import { TaskKindSelect } from "./TaskKindSelect";
import { browserTimeZone } from "./task-recurrence-draft";

/** O que a pessoa já tinha preenchido, e que passa de um formulário de criação ao outro. */
export interface NewTaskCarry {
  name: string;
  description: string;
  project: ProjectDto | null;
}

interface ScheduledTaskCreateViewProps {
  initial: NewTaskCarry;
  /** Escolher um tipo de tarefa de pessoa volta ao formulário comum. */
  onHumanKind: (kind: HumanTaskKind, carry: NewTaskCarry) => void;
  /** Volta para a tela de onde a pessoa veio, depois de salvar ou de descartar. */
  onLeave: () => void;
}

const CONFLICT_MESSAGE = "Você já tem 20 tarefas agendadas ativas, o máximo permitido.";
const FORBIDDEN_MESSAGE = "Você não tem permissão para criar tarefas agendadas.";
const REFUSED_MESSAGE = "A API recusou alguma entrada. Confira os campos e tente de novo.";
const FAILED_MESSAGE = "Não foi possível criar a tarefa agendada. Tente novamente.";

/** A criação da tarefa agendada: nome, instrução para a IA, projeto e agendamento, com a regra e as próximas execuções. */
export function ScheduledTaskCreateView({ initial, onHumanKind, onLeave }: ScheduledTaskCreateViewProps) {
  const [carry, setCarry] = useState(initial);
  // O fuso gravado é o do aparelho: "07:00" é 07:00 para quem criou.
  const [schedule, setSchedule] = useState<Schedule>(() => defaultSchedule(new Date(), browserTimeZone()));
  const [errors, setErrors] = useState<{ name?: string; description?: string }>({});
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [idempotencyKey] = useState(newIdempotencyKey);
  const busy = useRef(false);
  const now = useNow() ?? new Date();
  const problem = scheduleProblem(schedule, now);

  const change = (patch: Partial<NewTaskCarry>) => setCarry((current) => ({ ...current, ...patch }));

  async function save() {
    if (busy.current) return;
    const name = carry.name.trim();
    const description = carry.description.trim();
    const problems = {
      ...(name ? {} : { name: "Dê um nome à tarefa agendada." }),
      ...(description ? {} : { description: "Escreva a instrução para a IA." }),
    };
    setErrors(problems);
    // O problema do agendamento já está na tela, sob os campos dele.
    if (Object.keys(problems).length > 0 || scheduleProblem(schedule, new Date())) return;

    busy.current = true;
    setSaving(true);
    setFailure(null);
    try {
      await createScheduledTask(
        { name, description, ...(carry.project ? { projectId: carry.project.id } : {}), schedule },
        { idempotencyKey },
      );
      window.dispatchEvent(new Event(agendaRefreshEvent));
      onLeave();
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
          <EditBar>Nova tarefa</EditBar>
          <div className={edit.summary}>
            <div className={edit.summaryRow}>
              <TaskKindSelect value="cron" scheduled onChange={(kind) => kind !== "cron" && onHumanKind(kind, carry)} />
            </div>
            <input
              id="task-name"
              type="text"
              aria-label="Título"
              placeholder="Nome da tarefa agendada"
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
          <ScheduleFields value={schedule} error={problem} onChange={(patch) => setSchedule((current) => ({ ...current, ...patch }))} />
          <ScheduleFacts schedule={schedule} now={now} blocked={problem !== null} />
        </DetailSection>
        <DetailSection title="Informações" labelId="scheduled-info">
          <div className={edit.rows}>
            <ProjectField project={carry.project ?? undefined} onPick={(project) => change({ project })} />
          </div>
        </DetailSection>
        {failure ? <DetailMessage alert>{failure}</DetailMessage> : null}
        <EditFooter saving={saving} onDiscard={onLeave} />
      </form>
    </DetailFrame>
  );
}

function failureMessage(cause: unknown): string {
  if (!(cause instanceof ApiRequestError)) return FAILED_MESSAGE;
  if (cause.kind === "conflict") return CONFLICT_MESSAGE;
  if (cause.kind === "forbidden") return FORBIDDEN_MESSAGE;
  return cause.kind === "invalid_input" ? REFUSED_MESSAGE : FAILED_MESSAGE;
}
