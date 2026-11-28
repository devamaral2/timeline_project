import { MessageSquare } from "lucide-react";
import Link from "next/link";
import { AgentStatusIcon } from "@/components/tasks/agent-status-icon";
import { agentStatusNames } from "@/components/tasks/agent-status-names";
import type { AgentChatOther } from "@/lib/agent-chat/use-agent-chat";
import styles from "./other-conversations.module.css";

interface OtherConversationsProps {
  conversations: readonly AgentChatOther[];
  /** Para onde leva a conversa (a tarefa `chat`); sem ela (o mockup), a linha é só texto. */
  href?: (id: string) => string | undefined;
  /** Chamado ao abrir uma conversa: o painel se fecha. */
  onOpen?: () => void;
}

/**
 * A faixa "Em andamento" do topo do chat (canvas "Assistente com nova conversa"): as outras conversas que ainda têm turno
 * rodando, cada uma com o título e o status do turno ("Trabalhando", "Na fila"). Sem nenhuma, não é desenhada.
 */
export function OtherConversations({ conversations, href, onOpen }: OtherConversationsProps) {
  if (conversations.length === 0) return null;
  return (
    <section className={styles.strip} aria-label="Outras conversas em andamento">
      <h3 className={styles.heading}>
        Em andamento
        <span className={styles.count}>{conversations.length}</span>
      </h3>
      <ul className={styles.list}>
        {conversations.map((conversation) => {
          const to = href?.(conversation.id);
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
              {to ? (
                <Link href={to} className={styles.row} onClick={onOpen}>
                  {content}
                </Link>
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
