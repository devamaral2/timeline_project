"use client";

import { isOpenAgentStatus, type AgentTaskStatus, type Schedule, type ScheduledTaskDto, type TaskDto } from "@repo/contracts";
import { Pencil, Play, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { agendaRefreshEvent } from "@/components/agenda/agenda-refresh";
import { BackLink, DetailFact, DetailFacts, DetailFrame, DetailMenu, DetailMessage, DetailSection, detailIcon, MenuItem, Prose } from "@/components/detail/detail-parts";
import { RecordSection } from "@/components/detail/record-section";
import { ProjectDetailLink } from "@/components/projects/ProjectDetailLink";
import { useMotionRouter } from "@/components/shell/navigation-motion";
import { AgentStatusIcon } from "@/components/tasks/agent-status-icon";
import { DeleteTaskDialog } from "@/components/tasks/DeleteTaskDialog";
import { TaskKindMark } from "@/components/tasks/task-kind-mark";
import controls from "@/components/ui/controls.module.css";
import { ApiRequestError, newIdempotencyKey } from "@/lib/api/client-request";
import { deleteScheduledTask, getScheduledTask, runScheduledTask, updateScheduledTask } from "@/lib/api/scheduled-tasks";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { AGENT_REQUEST_POLL_MS } from "@/lib/tasks/agent-request-model";
import { isAwaitingSchedule, SCHEDULED_IDLE_POLL_MS, scheduledTaskStatusName } from "@/lib/tasks/scheduled-task";
import { useNow } from "@/lib/tasks/use-now";
import { useOpenAgentRefresh } from "@/lib/tasks/use-open-agent-refresh";
import { ScheduledRunsSection } from "./ScheduledRunsSection";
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

const DELETE_WARNING = "As execuções vão junto, a que estiver em andamento é cancelada e nada mais roda.";

/**
 * O detalhe da tarefa agendada: o status, "Executar agora", o agendamento, o que ela pede à IA e as execuções (as
 * subtarefas). Editar e excluir ficam no menu "Mais ações"; o agendamento também se altera no lugar. A tela relê a
 * tarefa agendada sozinha enquanto há uma execução aberta ou uma vez a esperar.
 */
export function ScheduledTaskDetailView({ userId, task, onPull, notice }: ScheduledTaskDetailViewProps) {
  const router = useMotionRouter();
  const now = useNow();
  const { data, problem, reload } = useScheduledTask(task.id);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  usePullRefresh(() => onPull(reload));

  const runs = data?.runs ?? [];
  // A leitura da tarefa agendada é mais nova que a tarefa que abriu a tela.
  const { name, description, project } = data ?? task;
  const status = (data?.status ?? task.status) as AgentTaskStatus;
  const running = status === "running" || runs.some((run) => isOpenAgentStatus(run.status));
  const manual = useRunNow(task.id, reload);

  // Em execução, relê a cada intervalo curto; aguardando um horário marcado ou uma nova tentativa, sem pressa, para notar
  // que a execução começou.
  const awaiting = data !== null && isAwaitingSchedule(data);
  useOpenAgentRefresh(running || awaiting, reload, running ? AGENT_REQUEST_POLL_MS : SCHEDULED_IDLE_POLL_MS);

  /** O agendamento alterado no lugar: grava com o resto da tarefa como está e relê o próximo instante. */
  async function saveSchedule(saved: ScheduledTaskDto, schedule: Schedule) {
    await updateScheduledTask(task.id, { name: saved.name, description: saved.description, projectId: saved.project.id, schedule });
    // Já gravou: se a releitura falhar, o puxão na tela a traz.
    await reload().catch(() => {});
  }

  const lead = (
    <>
      <nav className={detail.topbar} aria-label="Navegação do registro">
        <BackLink href={`/${userId}/tarefas`} label="Voltar para Lista de tarefas" />
        <span className={detail.topbarTitle}>Tarefa agendada</span>
        <div className={detail.topbarActions}>
          <DetailMenu label="Mais ações">
            {(close) => (
              <>
                <MenuItem icon={<Pencil {...detailIcon} />} onClick={() => { close(); router.push(`/${userId}/tarefas/${task.id}/editar`); }}>Editar</MenuItem>
                <MenuItem icon={<Trash2 {...detailIcon} />} danger onClick={() => { close(); setConfirmingDelete(true); }}>Excluir</MenuItem>
              </>
            )}
          </DetailMenu>
        </div>
      </nav>
      <header className={detail.header}>
        <TaskKindMark kind={task.kind} tone="brand" />
        <h1 className={detail.title}>{name}</h1>
        <p className={styles.status} role="status">
          <AgentStatusIcon status={status} size={16} label={scheduledTaskStatusName(status)} />
          {scheduledTaskStatusName(status)}
        </p>
      </header>
      <div className={styles.run}>
        <button type="button" className={`${controls.primaryButton} ${styles.runButton}`} disabled={running || manual.starting} onClick={() => void manual.start()}>
          <Play aria-hidden />
          {running || manual.starting ? "Executando…" : "Executar agora"}
        </button>
        {manual.error ? <DetailMessage alert>{manual.error}</DetailMessage> : null}
      </div>
    </>
  );

  return (
    <DetailFrame type={task.kind} leadLabel="Resumo da tarefa" bodyLabel="Conteúdo da tarefa" lead={lead}>
      {notice ? <DetailMessage alert>{notice}</DetailMessage> : null}
      {data && now ? <ScheduleSection schedule={data.schedule} now={now} onSave={(next) => saveSchedule(data, next)} /> : null}
      {problem === "missing" ? <DetailMessage>Esta tarefa não tem agendamento.</DetailMessage> : null}
      {problem === "failed" ? <DetailMessage alert>Não foi possível carregar o agendamento e as execuções.</DetailMessage> : null}
      <DetailSection title="O que executa" labelId="scheduled-action">
        <DetailFacts label="O que executa">
          <DetailFact label="Ação">Chamada à IA</DetailFact>
        </DetailFacts>
        {description ? <Prose clamp>{description}</Prose> : <DetailMessage>Sem instrução.</DetailMessage>}
      </DetailSection>
      {/* Sem a leitura, "nenhuma execução" seria mentira: a seção só fica para o que há a mostrar ou a esperar. */}
      {!problem || runs.length > 0 ? <ScheduledRunsSection userId={userId} runs={runs} loading={!data && !problem} /> : null}
      <DetailSection title="Informações" labelId="scheduled-info">
        <DetailFacts label="Informações">
          <DetailFact label="Projeto"><ProjectDetailLink userId={userId} project={project} from={`/${userId}/tarefas/${task.id}`} /></DetailFact>
        </DetailFacts>
      </DetailSection>
      <RecordSection createdAt={task.createdAt} updatedAt={data?.updatedAt ?? task.updatedAt} />
      {confirmingDelete ? (
        <DeleteTaskDialog
          taskId={task.id}
          taskName={name}
          title="Excluir tarefa agendada"
          warning={DELETE_WARNING}
          remove={deleteScheduledTask}
          onClose={() => setConfirmingDelete(false)}
          onDeleted={() => {
            window.dispatchEvent(new Event(agendaRefreshEvent));
            // Voltar poderia cair numa execução, que foi excluída junto.
            router.replace(`/${userId}/tarefas`);
          }}
        />
      ) : null}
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

/** O "Executar agora": pede a execução e relê. A chave só muda depois de uma resposta, para repetir sem duplicar. */
function useRunNow(taskId: string, reload: () => Promise<void>) {
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef<string | null>(null);

  async function start() {
    setStarting(true);
    setError(null);
    key.current ??= newIdempotencyKey();
    try {
      await runScheduledTask(taskId, { idempotencyKey: key.current });
      key.current = null;
    } catch (cause) {
      if (!(cause instanceof ApiRequestError && cause.kind === "conflict")) {
        setError("Não foi possível executar agora. Tente de novo.");
        setStarting(false);
        return;
      }
      key.current = null;
      setError("Já há uma execução em andamento.");
    }
    // A execução já existe: se a releitura falhar, o puxão na tela a traz.
    await reload().catch(() => {});
    setStarting(false);
  }

  return { start, starting, error };
}
