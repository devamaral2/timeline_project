"use client";

import type { ThreadDto } from "@repo/contracts";
import Link from "next/link";
import { RunKindMark } from "@/components/agent-runs/RunKindMark";
import { RunStatusIcon } from "@/components/agent-runs/RunStatusIcon";
import { agentRunStatusName } from "@/lib/agent-runs/run-list";
import { threadTitle } from "@/lib/threads/thread-groups";
import { ThreadConversationLink } from "./ThreadConversationLink";
import styles from "./threads.module.css";

/**
 * A faixa "Em andamento" do topo da lista de threads, a mesma do chat com IA (`OtherConversations`): o titulo com a contagem e
 * uma linha por thread ativa (na fila, trabalhando ou aguardando resposta), de qualquer tipo, com o icone do tipo, o titulo e o
 * status. A linha abre o detalhe; a seta abre a conversa no momento atual. Sem thread ativa, nao e desenhada.
 */
export function ThreadsInProgress({ threads, userId }: { threads: readonly ThreadDto[]; userId: string }) {
  if (threads.length === 0) return null;
  return (
    <section className={styles.strip} aria-label="Em andamento">
      <h3 className={styles.stripHeading}>
        Em andamento
        <span className={styles.stripCount}>{threads.length}</span>
      </h3>
      <ul className={styles.stripList}>
        {threads.map((thread) => (
          <li key={thread.id} className={styles.stripRow}>
            <Link href={`/${userId}/execucoes/threads/${encodeURIComponent(thread.id)}`} className={styles.stripLink}>
              {thread.lastRun ? <RunKindMark kind={thread.lastRun.kind} size={15} /> : <span aria-hidden />}
              <span className={styles.stripTitle} data-part="title">{threadTitle(thread)}</span>
              {thread.status ? (
                <span className={styles.stripStatus} data-status={thread.status}>
                  {agentRunStatusName(thread.status)}
                  <RunStatusIcon status={thread.status} phase={thread.phase} size={16} decorative />
                </span>
              ) : null}
            </Link>
            <ThreadConversationLink thread={thread} userId={userId} variant="arrow" />
          </li>
        ))}
      </ul>
    </section>
  );
}
