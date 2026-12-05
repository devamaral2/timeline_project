"use client";

import type { TaskDto } from "@repo/contracts";
import { BackLink, DetailFrame, DetailMessage } from "@/components/detail/detail-parts";
import { RecordSection } from "@/components/detail/record-section";
import taskStyles from "@/components/task-detail/task-detail.module.css";
import { isDeployRunning } from "@/lib/deploy/deploy-run-model";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { DeployFailureSection } from "./DeployFailureSection";
import { DeployInfoSection } from "./DeployInfoSection";
import { DeployProgressSection } from "./DeployProgressSection";
import { DeploySessionsSection } from "./DeploySessionsSection";
import { DeployTaskHeader } from "./DeployTaskHeader";
import { useDeployRun } from "./use-deploy-run";

interface DeployTaskDetailViewProps {
  userId: string;
  task: TaskDto;
  /** Relê a tarefa. A releitura da execução em andamento chama isto a cada batida, para pegar o fim e a data; a falha dela não pode trocar a tela (a página passa uma releitura que só avisa). */
  onChanged: () => Promise<void>;
  /** O puxão na tela: relê a tarefa junto com a execução e avisa se algo falhar. */
  onPull: (alsoRead?: () => Promise<void>) => Promise<void>;
  /** O aviso de um puxão que falhou. Fica no topo do conteúdo, onde a pessoa puxou. */
  notice?: string | null;
}

/**
 * O detalhe da tarefa de deploy (ADR 0031), no molde do detalhe da tarefa de agente: barra do topo, cabeçalho (tipo,
 * título, commit e status do agente, sem situação) e as seções Andamento, Informações, Sessões, Falha (só quando falhou)
 * e Registro. Os dados vêm do instantâneo que o pipeline relatou, lido por `getDeployRun`, e a tela o relê enquanto
 * ele roda. Sem o campo do agente no rodapé: o deploy não se conversa nem se edita.
 */
export function DeployTaskDetailView({ userId, task, onChanged, onPull, notice }: DeployTaskDetailViewProps) {
  const { run, load, reload } = useDeployRun(task.id, onChanged);

  // Puxar a tela para baixo relê a execução e a tarefa, sem esperar a próxima batida.
  usePullRefresh(() => onPull(reload));

  const lead = (
    <>
      <nav className={taskStyles.topbar} aria-label="Navegação do registro">
        <BackLink href={`/${userId}/tarefas`} label="Voltar para Lista de tarefas" />
        <span className={taskStyles.topbarTitle}>Tarefa</span>
        <div className={taskStyles.topbarActions} />
      </nav>
      {run ? <DeployTaskHeader task={task} run={run} /> : null}
    </>
  );

  return (
    <DetailFrame type={task.kind} leadLabel="Resumo da tarefa" bodyLabel="Conteúdo da tarefa" lead={lead}>
      {notice ? <DetailMessage alert>{notice}</DetailMessage> : null}
      {run ? (
        <>
          <DeployProgressSection run={run} />
          <DeployInfoSection run={run} />
          <DeploySessionsSection key={task.id} taskId={task.id} run={run} />
          <DeployFailureSection run={run} />
          <RecordSection createdAt={task.createdAt} updatedAt={task.updatedAt} changing={isDeployRunning(run)} />
        </>
      ) : load === "missing" ? (
        <DetailMessage alert>Execução de deploy não encontrada.</DetailMessage>
      ) : load === "error" ? (
        <DetailMessage alert>Não foi possível carregar a execução de deploy. Tente novamente.</DetailMessage>
      ) : (
        <DetailMessage>Carregando execução de deploy…</DetailMessage>
      )}
    </DetailFrame>
  );
}
