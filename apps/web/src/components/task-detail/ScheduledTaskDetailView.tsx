"use client";

import type { AgentTaskStatus, TaskDto } from "@repo/contracts";
import { Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { BackLink, DetailFact, DetailFacts, DetailFrame, DetailMessage, DetailSection, Prose } from "@/components/detail/detail-parts";
import { RecordSection } from "@/components/detail/record-section";
import { ProjectDetailLink } from "@/components/projects/ProjectDetailLink";
import { AgentStatusIcon } from "@/components/tasks/agent-status-icon";
import { TaskKindMark } from "@/components/tasks/task-kind-mark";
import controls from "@/components/ui/controls.module.css";
import { getTask } from "@/lib/api/tasks";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { isOpenRun, scheduledTaskStatusName } from "@/lib/tasks/scheduled-task";
import { useNow } from "@/lib/tasks/use-now";
import { useSchedule } from "@/lib/tasks/use-schedule";
import { ScheduledRunsSection, type ScheduledRun } from "./ScheduledRunsSection";
import { ScheduleSection } from "./ScheduleSection";
import detail from "./task-detail.module.css";
import styles from "./scheduled-task.module.css";

interface ScheduledTaskDetailViewProps {
  userId: string;
  task: TaskDto;
  /** O puxão na tela: relê a tarefa. */
  onPull: () => Promise<void>;
  notice?: string | null;
}

/** Os tempos da execução simulada: na fila, rodando, concluída. */
const START_AFTER_MS = 1200;
const FINISH_AFTER_MS = 6000;

/**
 * O detalhe da tarefa agendada: o status, "Executar agora", o agendamento, o que ela pede à IA e as execuções (as
 * subtarefas). Prévia de frontend: o agendamento fica no navegador e a execução manual é simulada.
 */
export function ScheduledTaskDetailView({ userId, task, onPull, notice }: ScheduledTaskDetailViewProps) {
  const now = useNow();
  const [schedule, saveSchedule] = useSchedule(task.id);
  const stored = useRuns(task.subtaskIds);
  const manual = useSimulatedRuns();

  usePullRefresh(() => onPull());

  const runs = [...manual.runs, ...(stored.runs ?? [])];
  const running = task.status === "running" || runs.some((run) => isOpenRun(run.status));
  const status: AgentTaskStatus = running ? "running" : manual.runs.length > 0 ? "queued" : (task.status as AgentTaskStatus);

  const lead = (
    <>
      <nav className={detail.topbar} aria-label="Navegação do registro">
        <BackLink href={`/${userId}/tarefas`} label="Voltar para Lista de tarefas" />
        <span className={detail.topbarTitle}>Tarefa agendada</span>
        <div className={detail.topbarActions} />
      </nav>
      <header className={detail.header}>
        <TaskKindMark kind={task.kind} tone="brand" />
        <h1 className={detail.title}>{task.name}</h1>
        <p className={styles.status} role="status">
          <AgentStatusIcon status={status} size={16} label={scheduledTaskStatusName(status)} />
          {scheduledTaskStatusName(status)}
        </p>
      </header>
      <div className={styles.run}>
        <button type="button" className={`${controls.primaryButton} ${styles.runButton}`} disabled={running} onClick={manual.start}>
          <Play aria-hidden />
          {running ? "Executando…" : "Executar agora"}
        </button>
        <p className={styles.preview}>Prévia: a execução é simulada. Nada é enviado à IA nem gravado.</p>
      </div>
    </>
  );

  return (
    <DetailFrame type={task.kind} leadLabel="Resumo da tarefa" bodyLabel="Conteúdo da tarefa" lead={lead}>
      {notice ? <DetailMessage alert>{notice}</DetailMessage> : null}
      {schedule && now ? <ScheduleSection schedule={schedule} now={now} onSave={saveSchedule} /> : null}
      <DetailSection title="O que executa" labelId="scheduled-action">
        <DetailFacts label="O que executa">
          <DetailFact label="Ação">Chamada à IA</DetailFact>
        </DetailFacts>
        {task.description ? <Prose clamp>{task.description}</Prose> : <DetailMessage>Sem instrução.</DetailMessage>}
      </DetailSection>
      <ScheduledRunsSection userId={userId} runs={runs} loading={stored.runs === null} failed={stored.failed} />
      <DetailSection title="Informações" labelId="scheduled-info">
        <DetailFacts label="Informações">
          <DetailFact label="Projeto"><ProjectDetailLink userId={userId} project={task.project} from={`/${userId}/tarefas/${task.id}`} /></DetailFact>
        </DetailFacts>
      </DetailSection>
      <RecordSection createdAt={task.createdAt} updatedAt={task.updatedAt} />
    </DetailFrame>
  );
}

/** As execuções gravadas: as subtarefas, lidas uma a uma, como a seção "Subtarefas" faz. */
function useRuns(ids: string[]): { runs: ScheduledRun[] | null; failed: boolean } {
  const key = ids.join(",");
  const [state, setState] = useState<{ runs: ScheduledRun[] | null; failed: boolean }>({ runs: null, failed: false });

  useEffect(() => {
    let cancelled = false;
    const wanted = key ? key.split(",") : [];
    void Promise.allSettled(wanted.map((id) => getTask(id))).then((results) => {
      if (cancelled) return;
      setState({
        runs: results.flatMap((result) =>
          result.status === "fulfilled"
            ? [{
                id: result.value.id,
                status: result.value.status as AgentTaskStatus,
                startedAt: result.value.startedAt,
                finishedAt: result.value.finishedAt,
              }]
            : [],
        ),
        failed: results.some((result) => result.status === "rejected"),
      });
    });
    return () => {
      cancelled = true;
    };
  }, [key]);

  return state;
}

/** O "Executar agora" da prévia: uma execução que passa por aguardando, em execução e concluída, só na tela. */
function useSimulatedRuns(): { runs: ScheduledRun[]; start: () => void } {
  const [runs, setRuns] = useState<ScheduledRun[]>([]);
  const timers = useRef<number[]>([]);

  useEffect(() => () => {
    for (const timer of timers.current) window.clearTimeout(timer);
  }, []);

  function start() {
    const startedAt = new Date().toISOString();
    const id = `simulada-${startedAt}`;
    const update = (patch: Partial<ScheduledRun>) => setRuns((current) => current.map((run) => (run.id === id ? { ...run, ...patch } : run)));
    setRuns((current) => [{ id, status: "queued", startedAt, simulated: true }, ...current]);
    timers.current.push(
      window.setTimeout(() => update({ status: "running" }), START_AFTER_MS),
      window.setTimeout(() => update({ status: "completed", finishedAt: new Date().toISOString() }), FINISH_AFTER_MS),
    );
  }

  return { runs, start };
}
