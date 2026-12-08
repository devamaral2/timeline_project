"use client";

import type { TaskDto } from "@repo/contracts";
import { BackLink, DetailFrame, DetailMessage } from "@/components/detail/detail-parts";
import { RecordSection } from "@/components/detail/record-section";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { isScheduledRun } from "@/lib/tasks/scheduled-task";
import { AgentTaskHeader } from "./AgentTaskHeader";
import { AgentEntriesSection } from "./AgentEntriesSection";
import { AgentFailureSection } from "./AgentFailureSection";
import { AgentRequestBar } from "./AgentRequestBar";
import { AgentInfoSection } from "./AgentInfoSection";
import { AgentProducedSection } from "./AgentProducedSection";
import { AgentSessionSection } from "./AgentSessionSection";
import { AgentStepsSection } from "./AgentStepsSection";
import { ScheduledRunAnswerSection, ScheduledRunCancel } from "./ScheduledRunSections";
import { TaskHierarchySection } from "./TaskHierarchySection";
import { useAgentRequest } from "./use-agent-request";
import styles from "./task-detail.module.css";

interface AgentTaskDetailViewProps {
  userId: string;
  task: TaskDto;
  /** Relê a tarefa. A releitura do pedido em aberto chama isto a cada batida, para pegar a conclusão. */
  onChanged: () => Promise<void>;
  /** O puxão na tela: relê a tarefa junto com o que `alsoRead` trouxer (aqui, o pedido) e avisa se algo falhar. */
  onPull: (alsoRead?: () => Promise<void>) => Promise<void>;
  /** O aviso de um puxão que falhou. Fica no topo do conteúdo, onde a pessoa puxou. */
  notice?: string | null;
}

/**
 * O detalhe da tarefa de agente: a forma do agente, sem edição. Os dados vêm da tarefa e, por cima, do pedido
 * com o mesmo id. A tela é uma coluna de seções separadas, e as próximas acrescentam as suas nos lugares marcados:
 *   - 47: a falha antes do Registro, que fecha as seções, e o campo do agente no rodapé; "Cancelar pedido" na linha de status
 *     (no topo, em `AgentTaskHeader`), e o menu "Mais ações" na barra do topo.
 */
export function AgentTaskDetailView({ userId, task, onChanged, onPull, notice }: AgentTaskDetailViewProps) {
  const { request, load, applyRequest, reload } = useAgentRequest(task.id, onChanged);

  // Puxar a tela para baixo relê o pedido e a tarefa, sem esperar a próxima batida.
  usePullRefresh(() => onPull(reload));

  const lead = (
    <>
      <nav className={styles.topbar} aria-label="Navegação do registro">
        <BackLink href={`/${userId}/tarefas`} label="Voltar para Lista de tarefas" />
        <span className={styles.topbarTitle}>Tarefa</span>
        <div className={styles.topbarActions} />
      </nav>
      {request ? <AgentTaskHeader task={task} request={request} onRequestChange={applyRequest} /> : null}
      {request && isScheduledRun(task) ? (
        <ScheduledRunCancel
          request={request}
          onCancelled={(view) => {
            applyRequest(view);
            // A releitura periódica para no estado final: a tarefa é relida aqui.
            void onChanged();
          }}
        />
      ) : null}
    </>
  );

  return (
    <DetailFrame type={task.kind} leadLabel="Resumo da tarefa" bodyLabel="Conteúdo da tarefa" lead={lead}>
      {notice ? <DetailMessage alert>{notice}</DetailMessage> : null}
      {request ? (
        <>
          <AgentInfoSection userId={userId} task={task} />
          <TaskHierarchySection userId={userId} task={task} />
          {isScheduledRun(task) ? <ScheduledRunAnswerSection request={request} /> : null}
          <AgentEntriesSection entries={request.trace?.entries ?? []} />
          <AgentStepsSection steps={request.steps} />
          <AgentProducedSection userId={userId} entities={request.entities} />
          <AgentSessionSection sessionId={request.sessionId} />
          <AgentFailureSection request={request} />
          <RecordSection createdAt={request.createdAt} updatedAt={request.updatedAt} />
          {/* A execução de uma tarefa agendada não é uma conversa: sem campo de resposta; o cancelamento fica no topo. */}
          {isScheduledRun(task) ? null : <AgentRequestBar userId={userId} request={request} onRequestChange={applyRequest} />}
        </>
      ) : load === "missing" ? (
        <DetailMessage alert>Pedido não encontrado.</DetailMessage>
      ) : load === "error" ? (
        <DetailMessage alert>Não foi possível carregar o pedido. Tente novamente.</DetailMessage>
      ) : (
        <DetailMessage>Carregando pedido…</DetailMessage>
      )}
    </DetailFrame>
  );
}
