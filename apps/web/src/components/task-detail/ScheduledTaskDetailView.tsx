"use client";

import { isOpenRequestStatus, type Schedule, type ScheduledTaskDto } from "@repo/contracts";
import { Pencil, Play, Trash2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { agendaRefreshEvent } from "@/components/agenda/agenda-refresh";
import { BackLink, DetailFact, DetailFacts, DetailFrame, DetailMenu, DetailMessage, DetailSection, detailIcon, MenuItem, Prose } from "@/components/detail/detail-parts";
import { RecordSection } from "@/components/detail/record-section";
import { ProjectDetailLink } from "@/components/projects/ProjectDetailLink";
import { useMotionRouter } from "@/components/shell/navigation-motion";
import { AgentStatusIcon } from "@/components/tasks/agent-status-icon";
import { DeleteTaskDialog } from "@/components/tasks/DeleteTaskDialog";
import { TaskKindMark } from "@/components/tasks/task-kind-mark";
import { ACTIVATION_NOTICE, useActivateScheduledTask } from "@/components/tasks/use-activate-scheduled-task";
import controls from "@/components/ui/controls.module.css";
import { MODEL_SETTINGS_LINK_TEXT, modelSettingsHref } from "@/lib/agent-chat/model-settings";
import { ApiRequestError, newIdempotencyKey } from "@/lib/api/client-request";
import { deleteScheduledTask, getScheduledTask, runScheduledTask, updateScheduledTask } from "@/lib/api/scheduled-tasks";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { freeRefusalText } from "@/lib/providers/free-refusal";
import { refusalText } from "@/lib/agent-chat/chat-failures";
import { AGENT_REQUEST_POLL_MS } from "@/lib/tasks/agent-request-model";
import { isAwaitingSchedule, SCHEDULED_IDLE_POLL_MS, scheduledTaskStatusName } from "@/lib/tasks/scheduled-task";
import { useNow } from "@/lib/tasks/use-now";
import { useOpenAgentRefresh } from "@/lib/tasks/use-open-agent-refresh";
import { ScheduledRunsSection } from "./ScheduledRunsSection";
import { ScheduleSection } from "./ScheduleSection";
import detail from "./task-detail.module.css";
import styles from "./scheduled-task.module.css";

/** Para onde a tela leva: tudo dentro da área das execuções (`/execucoes/agendadas/...`). */
export interface ScheduledTaskRoutes {
  back: string;
  backLabel: string;
  edit: string;
  /** Aonde a execução leva. */
  run: (runId: string) => string;
  /** Aonde se vai depois de excluir. */
  afterDelete: string;
  /** Esta mesma tela: para onde o projeto volta. */
  self: string;
}

interface ScheduledTaskDetailViewProps {
  userId: string;
  task: Pick<ScheduledTaskDto, "id" | "kind" | "name" | "description" | "project" | "status" | "createdAt" | "updatedAt">;
  routes: ScheduledTaskRoutes;
  /** O puxão na tela: relê a tarefa e, junto, o agendamento (`alsoRead`). */
  onPull: (alsoRead?: () => Promise<void>) => Promise<void>;
  notice?: string | null;
}

const DELETE_WARNING = "Nada mais é agendado e a thread vai para Finalizadas; as execuções feitas continuam nela. A que estiver em andamento é cancelada, mas o que ela já começou ainda pode terminar.";

/**
 * O detalhe da tarefa agendada: o status, "Ativar" na que aguarda ativação (ADR 0081), "Executar agora", o agendamento, o que ela pede à IA e as execuções (as
 * subtarefas). Editar e excluir ficam no menu "Mais ações"; o agendamento também se altera no lugar. A tela relê a
 * tarefa agendada sozinha enquanto há uma execução aberta, uma vez a esperar ou uma gravação que ela ainda não leu.
 */
export function ScheduledTaskDetailView({ userId, task, routes, onPull, notice }: ScheduledTaskDetailViewProps) {
  const router = useMotionRouter();
  const now = useNow();
  const { data, problem, behind, reload, reloadAfterWrite } = useScheduledTask(task.id);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  usePullRefresh(() => onPull(reload));

  const runs = data?.runs ?? [];
  // A leitura da tarefa agendada é mais nova que a tarefa que abriu a tela.
  const { name, description, project } = data ?? task;
  const status = data?.status ?? task.status;
  const running = status === "running" || runs.some((run) => isOpenRequestStatus(run.status));
  const manual = useRunNow(task.id, reloadAfterWrite);
  const activation = useActivateScheduledTask(task.id, reloadAfterWrite);
  const awaitingActivation = status === "awaiting_activation";

  // Em execução, ou com uma gravação por ler, relê a cada intervalo curto; aguardando um horário marcado ou uma nova
  // tentativa, sem pressa, para notar que a execução começou.
  const awaiting = data !== null && isAwaitingSchedule(data);
  useOpenAgentRefresh(running || awaiting || behind, reload, running || behind ? AGENT_REQUEST_POLL_MS : SCHEDULED_IDLE_POLL_MS);

  /** O agendamento alterado no lugar: grava só ele (nome, instrução e projeto ficam) e relê o próximo instante. */
  async function saveSchedule(schedule: Schedule) {
    await updateScheduledTask(task.id, { schedule });
    await reloadAfterWrite();
  }

  const lead = (
    <>
      <nav className={detail.topbar} aria-label="Navegação do registro">
        <BackLink href={routes.back} label={routes.backLabel} />
        <span className={detail.topbarTitle}>Tarefa agendada</span>
        <div className={detail.topbarActions}>
          <DetailMenu label="Mais ações">
            {(close) => (
              <>
                <MenuItem icon={<Pencil {...detailIcon} />} onClick={() => { close(); router.push(routes.edit); }}>Editar</MenuItem>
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
        {awaitingActivation ? (
          <>
            <p className={styles.waiting}>{ACTIVATION_NOTICE}</p>
            <button type="button" className={`${controls.primaryButton} ${styles.runButton}`} disabled={activation.activating} onClick={() => void activation.activate()}>
              {activation.activating ? "Ativando…" : "Ativar"}
            </button>
          </>
        ) : null}
        {activation.failure ? <DetailMessage alert>{activation.failure}</DetailMessage> : null}
        <button type="button" className={`${awaitingActivation ? controls.outlineButton : controls.primaryButton} ${styles.runButton}`} disabled={running || manual.starting} onClick={() => void manual.start()}>
          <Play aria-hidden />
          {running || manual.starting ? "Executando…" : "Executar agora"}
        </button>
        {manual.error ? (
          <DetailMessage alert>
            {manual.error}
            {manual.freeRefused ? <> <Link href={modelSettingsHref(userId)}>{MODEL_SETTINGS_LINK_TEXT}</Link></> : null}
          </DetailMessage>
        ) : null}
      </div>
    </>
  );

  return (
    <DetailFrame type={task.kind} leadLabel="Resumo da tarefa" bodyLabel="Conteúdo da tarefa" lead={lead}>
      {notice ? <DetailMessage alert>{notice}</DetailMessage> : null}
      {behind && !problem ? <DetailMessage alert>Não foi possível atualizar a tela. Tentando de novo…</DetailMessage> : null}
      {data && now ? <ScheduleSection schedule={data.schedule} now={now} awaitingActivation={awaitingActivation} onSave={saveSchedule} /> : null}
      {problem === "missing" ? <DetailMessage>Esta tarefa não tem agendamento.</DetailMessage> : null}
      {problem === "failed" ? <DetailMessage alert>Não foi possível carregar o agendamento e as execuções.</DetailMessage> : null}
      <DetailSection title="O que executa" labelId="scheduled-action">
        <DetailFacts label="O que executa">
          <DetailFact label="Ação">Chamada à IA</DetailFact>
        </DetailFacts>
        {description ? <Prose clamp>{description}</Prose> : <DetailMessage>Sem instrução.</DetailMessage>}
      </DetailSection>
      {/* Sem a leitura, "nenhuma execução" seria mentira: a seção só fica para o que há a mostrar ou a esperar. */}
      {!problem || runs.length > 0 ? <ScheduledRunsSection runHref={routes.run} runs={runs} loading={!data && !problem} /> : null}
      <DetailSection title="Informações" labelId="scheduled-info">
        <DetailFacts label="Informações">
          <DetailFact label="Projeto"><ProjectDetailLink userId={userId} project={project} from={routes.self} /></DetailFact>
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
            router.replace(routes.afterDelete);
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
  /** Uma gravação foi aceita e a releitura dela falhou: a tela mostra o que havia antes. */
  behind: boolean;
}

/**
 * O agendamento, o próximo instante e as execuções, numa leitura só. `reload` relê sem apagar o que está na tela;
 * `reloadAfterWrite` relê depois de uma gravação aceita e, na falha, deixa `behind` até uma leitura chegar. Só a leitura
 * pedida por último vale: a resposta, ou a falha, de uma anterior que chegue depois é descartada.
 */
function useScheduledTask(taskId: string): ScheduledTaskRead & { reload: () => Promise<void>; reloadAfterWrite: () => Promise<void> } {
  const [read, setRead] = useState<ScheduledTaskRead>({ data: null, problem: null, behind: false });
  const latest = useRef(0);
  const unread = useRef(false);

  const reload = useCallback(async () => {
    latest.current += 1;
    const request = latest.current;
    try {
      const data = await getScheduledTask(taskId);
      if (request !== latest.current) return;
      unread.current = false;
      setRead({ data, problem: null, behind: false });
    } catch (cause) {
      if (request !== latest.current) return;
      if (cause instanceof ApiRequestError && cause.kind === "not_found") {
        unread.current = false;
        setRead({ data: null, problem: "missing", behind: false });
        return;
      }
      const behind = unread.current;
      setRead((current) => ({ data: current.data, problem: current.data ? null : "failed", behind }));
      // Quem puxou a tela avisa que a releitura falhou.
      throw cause;
    }
  }, [taskId]);

  const reloadAfterWrite = useCallback(async () => {
    unread.current = true;
    await reload().catch(() => {});
  }, [reload]);

  useEffect(() => {
    void reload().catch(() => {});
  }, [reload]);

  return { ...read, reload, reloadAfterWrite };
}

/** O "Executar agora": pede a execução e relê. A chave só muda depois de uma resposta, para repetir sem duplicar. */
function useRunNow(taskId: string, reloadAfterWrite: () => Promise<void>) {
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** O erro é o fim do uso grátis (spec #436): o texto do servidor diz o total, e a tela leva a Modelos e agentes. */
  const [freeRefused, setFreeRefused] = useState(false);
  const key = useRef<string | null>(null);

  async function start() {
    setStarting(true);
    setError(null);
    setFreeRefused(false);
    key.current ??= newIdempotencyKey();
    try {
      await runScheduledTask(taskId, { idempotencyKey: key.current });
      key.current = null;
    } catch (cause) {
      const refusal = freeRefusalText(cause);
      if (refusal) {
        // Nada foi criado, e a recusa é uma resposta: a próxima tentativa (depois de salvar uma chave) abre um pedido novo.
        key.current = null;
        setError(refusal);
        setFreeRefused(true);
        setStarting(false);
        return;
      }
      if (!(cause instanceof ApiRequestError && cause.kind === "conflict")) {
        setError(refusalText(cause) ?? "Não foi possível executar agora. Tente de novo.");
        setStarting(false);
        return;
      }
      key.current = null;
      setError("Já há uma execução em andamento.");
    }
    // A execução já existe: se a releitura falhar, só ela se repete, nunca o pedido.
    await reloadAfterWrite();
    setStarting(false);
  }

  return { start, starting, error, freeRefused };
}
