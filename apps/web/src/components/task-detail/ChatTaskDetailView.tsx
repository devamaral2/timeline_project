"use client";

import type { TaskDto } from "@repo/contracts";
import { BackLink, DetailFrame, DetailMessage } from "@/components/detail/detail-parts";
import { RecordSection } from "@/components/detail/record-section";
import { isOpenRequest } from "@/lib/tasks/agent-request-model";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { AgentTaskHeader } from "./AgentTaskHeader";
import { ChatConversationSection } from "./ChatConversationSection";
import { ChatInfoSection } from "./ChatInfoSection";
import { useAgentRequest } from "./use-agent-request";
import styles from "./task-detail.module.css";

interface ChatTaskDetailViewProps {
  userId: string;
  task: TaskDto;
  /** Relê a tarefa. A releitura da conversa em aberto chama isto a cada batida, para pegar a conclusão. */
  onChanged: () => Promise<void>;
  /** O puxão na tela: relê a tarefa junto com a conversa e avisa se algo falhar. */
  onPull: (alsoRead?: () => Promise<void>) => Promise<void>;
  /** O aviso de um puxão que falhou. Fica no topo do conteúdo, onde a pessoa puxou. */
  notice?: string | null;
}

/**
 * O detalhe da tarefa `chat`: aponta para a conversa, não a desenha. O topo é o do agente (tipo, título, situação só com
 * o turno terminado e o status do último turno), seguido de "Conversa" (a prévia que leva ao chat), "Informações" e "Registro".
 * Sem as seções do detalhe de agente (entradas, passos, sessão, registro) nem o campo do agente no rodapé: a conversa
 * continua no chat. As Informações levam a chave "Pular revisão".
 */
export function ChatTaskDetailView({ userId, task, onChanged, onPull, notice }: ChatTaskDetailViewProps) {
  const { request, load, applyRequest, reload } = useAgentRequest(task.id, onChanged);

  usePullRefresh(() => onPull(reload));

  const lead = (
    <>
      <nav className={styles.topbar} aria-label="Navegação do registro">
        <BackLink href={`/${userId}/tarefas`} label="Voltar para Lista de tarefas" />
        <span className={styles.topbarTitle}>Tarefa</span>
        <div className={styles.topbarActions} />
      </nav>
      {request ? <AgentTaskHeader task={task} request={request} onRequestChange={applyRequest} /> : null}
    </>
  );

  return (
    <DetailFrame type={task.kind} leadLabel="Resumo da tarefa" bodyLabel="Conteúdo da tarefa" lead={lead}>
      {notice ? <DetailMessage alert>{notice}</DetailMessage> : null}
      {request ? (
        <>
          <ChatConversationSection request={request} hermes={Boolean(task.hermes)} local={Boolean(task.local)} />
          <ChatInfoSection userId={userId} task={task} request={request} />
          <RecordSection createdAt={task.createdAt} updatedAt={task.updatedAt} changing={isOpenRequest(request.status)} />
        </>
      ) : load === "missing" ? (
        <DetailMessage alert>Conversa não encontrada.</DetailMessage>
      ) : load === "error" ? (
        <DetailMessage alert>Não foi possível carregar a conversa. Tente novamente.</DetailMessage>
      ) : (
        <DetailMessage>Carregando conversa…</DetailMessage>
      )}
    </DetailFrame>
  );
}
