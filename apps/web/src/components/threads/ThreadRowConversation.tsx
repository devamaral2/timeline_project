"use client";

import type { ThreadDto } from "@repo/contracts";
import { ArrowUpRight } from "lucide-react";
import { threadTitle } from "@/lib/threads/thread-groups";
import { ThreadConversationLink } from "./ThreadConversationLink";
import styles from "./threads.module.css";

/**
 * A seta da faixa Em andamento: abre a conversa da thread no momento atual (a ultima execucao). O caminho e o de
 * `ThreadConversationLink`: a thread de chat abre o chat (o painel do hub) no turno da execucao, sem sair da lista; as outras
 * abrem a conversa de leitura, rolada ate a execucao. A rotina que ainda nao disparou nao tem conversa: nao desenha nada.
 */
export function ThreadRowConversation({ thread, userId }: { thread: ThreadDto; userId: string }) {
  const lastRun = thread.lastRun;
  if (!lastRun) return null;
  return (
    <ThreadConversationLink
      userId={userId}
      threadId={thread.id}
      kind={thread.kind}
      runId={lastRun.id}
      className={styles.conversation}
      attributes={{ "aria-label": `Abrir a conversa de “${threadTitle(thread)}”` }}
    >
      <ArrowUpRight aria-hidden />
    </ThreadConversationLink>
  );
}
