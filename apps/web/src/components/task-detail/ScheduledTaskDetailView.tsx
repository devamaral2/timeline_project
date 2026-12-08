"use client";

import type { AgentTaskStatus, ScheduledTaskDto, TaskDto } from "@repo/contracts";
import { Play } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { BackLink, DetailFact, DetailFacts, DetailFrame, DetailMessage, DetailSection, Prose } from "@/components/detail/detail-parts";
import { RecordSection } from "@/components/detail/record-section";
import { ProjectDetailLink } from "@/components/projects/ProjectDetailLink";
import { AgentStatusIcon } from "@/components/tasks/agent-status-icon";
import { TaskKindMark } from "@/components/tasks/task-kind-mark";
import controls from "@/components/ui/controls.module.css";
import { ApiRequestError } from "@/lib/api/client-request";
import { getScheduledTask } from "@/lib/api/scheduled-tasks";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { isOpenRun, scheduledTaskStatusName } from "@/lib/tasks/scheduled-task";
import { useNow } from "@/lib/tasks/use-now";
import { ScheduledRunsSection, type ScheduledRun } from "./ScheduledRunsSection";
import { ScheduleSection } from "./ScheduleSection";
import detail from "./task-detail.module.css";
import styles from "./scheduled-task.module.css";

interface ScheduledTaskDetailViewProps {
  userId: string;
  task: TaskDto;
  /** O puxão na tela: relê a tarefa e, junto, o agendamento (`alsoRead`). */
  onPull: (alsoRead?: () => Promise<void>) => Promise<void>;
  notice?: string | null;
}

/** Os tempos da execução simulada: na fila, rodando, concluída. */
const START_AFTER_MS = 1200;
const FINISH_AFTER_MS = 6000;

/**
 * O detalhe da tarefa agendada: o status, "Executar agora", o agendamento, o que ela pede à IA e as execuções (as
 * subtarefas). O agendamento e as execuções vêm da API; a execução manual ainda é simulada.
 */
export function ScheduledTaskDetailView({ userId, task, onPull, notice }: ScheduledTaskDetailViewProps) {
  const now = useNow();
  const { data, problem, reload } = useScheduledTask(task.id);
  const manual = useSimulatedRuns();

  usePullRefresh(() => onPull(reload));

  const runs = [...manual.runs, ...(data?.runs ?? [])];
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
      {data && now ? <ScheduleSection schedule={data.schedule} now={now} /> : null}
      {problem === "missing" ? <DetailMessage>Esta tarefa não tem agendamento.</DetailMessage> : null}
      {problem === "failed" ? <DetailMessage alert>Não foi possível carregar o agendamento e as execuções.</DetailMessage> : null}
      <DetailSection title="O que executa" labelId="scheduled-action">
        <DetailFacts label="O que executa">
          <DetailFact label="Ação">Chamada à IA</DetailFact>
        </DetailFacts>
        {task.description ? <Prose clamp>{task.description}</Prose> : <DetailMessage>Sem instrução.</DetailMessage>}
      </DetailSection>
      {/* Sem a leitura, "nenhuma execução" seria mentira: a seção só fica para o que há a mostrar ou a esperar. */}
      {!problem || runs.length > 0 ? <ScheduledRunsSection userId={userId} runs={runs} loading={!data && !problem} /> : null}
      <DetailSection title="Informações" labelId="scheduled-info">
        <DetailFacts label="Informações">
          <DetailFact label="Projeto"><ProjectDetailLink userId={userId} project={task.project} from={`/${userId}/tarefas/${task.id}`} /></DetailFact>
        </DetailFacts>
      </DetailSection>
      <RecordSection createdAt={task.createdAt} updatedAt={task.updatedAt} />
    </DetailFrame>
  );
}

interface ScheduledTaskRead {
  data: ScheduledTaskDto | null;
  /** `missing`: a tarefa não tem agendamento. `failed`: a leitura falhou. */
  problem: "missing" | "failed" | null;
}

/** O agendamento, o próximo instante e as execuções, numa leitura só. `reload` relê sem apagar o que está na tela. */
function useScheduledTask(taskId: string): ScheduledTaskRead & { reload: () => Promise<void> } {
  const [read, setRead] = useState<ScheduledTaskRead>({ data: null, problem: null });

  const reload = useCallback(async () => {
    try {
      setRead({ data: await getScheduledTask(taskId), problem: null });
    } catch (cause) {
      if (cause instanceof ApiRequestError && cause.kind === "not_found") {
        setRead({ data: null, problem: "missing" });
        return;
      }
      setRead((current) => ({ data: current.data, problem: current.data ? null : "failed" }));
      // Quem puxou a tela avisa que a releitura falhou.
      throw cause;
    }
  }, [taskId]);

  useEffect(() => {
    void reload().catch(() => {});
  }, [reload]);

  return { ...read, reload };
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
