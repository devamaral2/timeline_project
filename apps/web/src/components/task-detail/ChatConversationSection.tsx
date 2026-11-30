"use client";

import type { RequestDto } from "@repo/contracts";
import { ArrowRight, LoaderCircle } from "lucide-react";
import { DetailSection } from "@/components/detail/detail-parts";
import { requestHubOpen } from "@/components/hub/hub-open";
import { chatConversationOf, momentOfDay } from "@/lib/tasks/chat-conversation";
import { useNow } from "@/lib/tasks/use-now";
import styles from "./chat-task-detail.module.css";

/**
 * A seção "Conversa" do detalhe da tarefa `chat`: a contagem de turnos e uma prévia em faixa de largura inteira com o
 * primeiro pedido e, embaixo, "Continuar de onde parou" com a hora da última mensagem. Com um turno rodando, o passo em
 * curso aparece entre os dois. A conversa em si não se desenha aqui: a faixa inteira é o atalho que abre o chat com
 * a conversa carregada (`hermes` diz se ela é do Hermes, para o chat abrir no modo dela).
 */
export function ChatConversationSection({ request, hermes = false }: { request: RequestDto; hermes?: boolean }) {
  const now = useNow() ?? new Date(request.updatedAt);
  const conversation = chatConversationOf(request);
  const count = `${conversation.turnCount} ${conversation.turnCount === 1 ? "turno" : "turnos"}`;

  return (
    <DetailSection title="Conversa" count={count} labelId="chat-conversation">
      <button type="button" className={styles.preview} aria-label="Continuar a conversa de onde parou" onClick={() => requestHubOpen({ conversation: { id: request.id, hermes } })}>
        <span className={styles.first}>
          <span className={styles.firstMeta}>primeiro pedido · {momentOfDay(conversation.firstAt, now)}</span>
          <span className={styles.firstText}>{conversation.firstText}</span>
        </span>
        {conversation.progress ? (
          <span className={styles.progress}>
            <LoaderCircle aria-hidden size={14} strokeWidth={2} data-spin />
            {conversation.progress}
          </span>
        ) : null}
        <span className={styles.resume}>
          <span className={styles.resumeLabel}>Continuar de onde parou</span>
          <span className={styles.resumeAt}>{conversation.lastAt ? momentOfDay(conversation.lastAt, now) : "agora"}</span>
          <ArrowRight aria-hidden size={16} strokeWidth={1.75} className={styles.arrow} />
        </span>
      </button>
    </DetailSection>
  );
}
