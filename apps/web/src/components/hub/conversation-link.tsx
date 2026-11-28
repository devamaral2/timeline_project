import { ArrowRight, ListChecks } from "lucide-react";
import Link from "next/link";
import styles from "./conversation-link.module.css";

interface ConversationLinkProps {
  title: string;
  /** Para onde leva a tarefa da conversa; sem ela (o mockup), o link não é desenhado. */
  href: string | undefined;
  /** Chamado ao voltar à tarefa: o painel se fecha. */
  onOpen?: () => void;
}

/** O link do topo do chat com uma conversa carregada: ícone de tarefas, o título dela e "Ver tarefa" (volta ao detalhe). */
export function ConversationLink({ title, href, onOpen }: ConversationLinkProps) {
  if (!href) return null;
  return (
    <Link href={href} className={styles.link} aria-label={`Ver a tarefa “${title}”`} onClick={onOpen}>
      <ListChecks aria-hidden className={styles.mark} strokeWidth={1.75} />
      <span className={styles.title}>{title}</span>
      <span className={styles.action}>Ver tarefa</span>
      <ArrowRight aria-hidden className={styles.arrow} strokeWidth={1.75} />
    </Link>
  );
}
