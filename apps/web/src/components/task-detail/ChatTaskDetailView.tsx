"use client";

import { BackLink, DetailFrame, DetailMessage } from "@/components/detail/detail-parts";
import { RecordSection } from "@/components/detail/record-section";
import { isOpenRequest } from "@/lib/tasks/agent-request-model";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { ChatConversationHeader } from "./ChatConversationHeader";
import { ChatConversationSection } from "./ChatConversationSection";
import { ChatInfoSection } from "./ChatInfoSection";
import { useAgentRequest } from "./use-agent-request";
import styles from "./task-detail.module.css";

interface ChatTaskDetailViewProps {
  userId: string;
  /** O id da conversa: o que `POST /api/requests` respondeu (o do `agents.db`, ou, enquanto a criação é a antiga, o da tarefa). */
  conversationId: string;
}

/** Nada a reler fora do pedido: a conversa não tem tarefa por trás. */
const nothingToReread = async () => {};

/**
 * O detalhe da conversa (`chat`): aponta para a conversa, não a desenha. Lê só `GET /api/requests/:id` (o contrato
 * `RequestDto`), então vale para a conversa do `agents.db` e para a que ainda mora no armazenamento antigo, sem nunca
 * pedir `/api/tasks`. O topo é o do agente (tipo, título, situação só com o turno terminado e o status do último turno),
 * seguido de "Conversa" (a prévia que leva ao chat), "Informações" e "Registro". Sem as seções do detalhe de agente
 * (entradas, passos, sessão) nem o campo do agente no rodapé: a conversa continua no chat.
 */
export function ChatTaskDetailView({ userId, conversationId }: ChatTaskDetailViewProps) {
  const { request, load, applyRequest, reload } = useAgentRequest(conversationId, nothingToReread);

  usePullRefresh(() => reload().catch(() => {}));

  const lead = (
    <>
      <nav className={styles.topbar} aria-label="Navegação do registro">
        <BackLink href={`/${userId}/tarefas`} label="Voltar para Lista de tarefas" />
        <span className={styles.topbarTitle}>Conversa</span>
        <div className={styles.topbarActions} />
      </nav>
      {request ? <ChatConversationHeader request={request} onRequestChange={applyRequest} /> : null}
    </>
  );

  return (
    <DetailFrame type="chat" leadLabel="Resumo da conversa" bodyLabel="Conteúdo da conversa" lead={lead}>
      {request ? (
        <>
          <ChatConversationSection request={request} hermes={request.route === "hermes"} local={request.route === "local"} />
          <ChatInfoSection userId={userId} request={request} />
          <RecordSection createdAt={request.createdAt} updatedAt={request.updatedAt} changing={isOpenRequest(request.status)} />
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
