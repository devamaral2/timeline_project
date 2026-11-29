import { MessageSquare } from "lucide-react";
import { AgentStatusIcon } from "@/components/tasks/agent-status-icon";
import { agentStatusNames } from "@/components/tasks/agent-status-names";
import type { AgentChatOther } from "@/lib/agent-chat/use-agent-chat";
import styles from "./other-conversations.module.css";

interface OtherConversationsProps {
  conversations: readonly AgentChatOther[];
  /** Abre a conversa no chat (a tarefa `chat` carregada); sem ela (o mockup), a linha é só texto. */
  onOpen?: (id: string) => void;
}

/**
 * A faixa "Em andamento" do topo do chat (canvas "Assistente com nova conversa"): as outras conversas que ainda têm turno
 * rodando, cada uma com o título e o status do turno ("Trabalhando", "Na fila"). Sem nenhuma, não é desenhada.
 */
export function OtherConversations({ conversations, onOpen }: OtherConversationsProps) {
  if (conversations.length === 0) return null;
  return (
    <section className={styles.strip} aria-label="Outras conversas em andamento">
      <h3 className={styles.heading}>
        Em andamento
        <span className={styles.count}>{conversations.length}</span>
      </h3>
      <ul className={styles.list}>
        {conversations.map((conversation) => {
          const content = (
            <>
              <MessageSquare aria-hidden className={styles.mark} />
              <span className={styles.title}>{conversation.title}</span>
              <span className={styles.status} data-status={conversation.status}>
                {/* O ícone já diz o nome por inteiro ("Agente, trabalhando"); o texto é só para quem enxerga. */}
                <span aria-hidden="true">{agentStatusNames[conversation.status]}</span>
                <AgentStatusIcon status={conversation.status} size={16} />
              </span>
            </>
          );
          return (
            <li key={conversation.id}>
              {onOpen ? (
                <button type="button" className={styles.row} onClick={() => onOpen(conversation.id)}>
                  {content}
                </button>
              ) : (
                <span className={styles.row}>{content}</span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
