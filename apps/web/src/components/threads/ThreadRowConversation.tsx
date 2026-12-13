"use client";

import type { ThreadDto } from "@repo/contracts";
import { ArrowUpRight, MessageSquare } from "lucide-react";
import { awaitsReply, threadTitle } from "@/lib/threads/thread-groups";
import { opensReading } from "@/lib/threads/thread-conversation";
import { ThreadConversationLink } from "./ThreadConversationLink";
import styles from "./threads.module.css";

/**
 * O atalho da conversa de uma thread, no momento atual (a ultima execucao): o balao da linha da lista e a seta da faixa Em
 * andamento. O caminho e o de `ThreadConversationLink`: a thread de chat abre o chat (o painel do hub) no turno da execucao,
 * sem sair da lista; as outras abrem a conversa de leitura, rolada ate a execucao. Na thread de chat que parou numa pergunta
 * o balao vira "Responder", em ambar, e o chat abre com o foco no campo de mensagem. A rotina que ainda nao disparou nao tem
 * conversa: nao desenha nada.
 */
export function ThreadRowConversation({ thread, userId, variant }: { thread: ThreadDto; userId: string; variant: "balloon" | "arrow" }) {
  const lastRun = thread.lastRun;
  if (!lastRun) return null;
  const title = threadTitle(thread);
  const reply = variant === "balloon" && !opensReading(thread.kind) && awaitsReply(thread);
  const label = variant === "arrow" ? `Abrir a conversa de “${title}”` : reply ? `Responder em “${title}”` : `Conversa de “${title}”`;
  const Icon = variant === "arrow" ? ArrowUpRight : MessageSquare;
  return (
    <ThreadConversationLink
      userId={userId}
      threadId={thread.id}
      kind={thread.kind}
      runId={lastRun.id}
      reply={reply}
      className={styles.conversation}
      attributes={{ "aria-label": label, "data-variant": variant, "data-reply": reply ? "true" : "false" }}
    >
      <Icon aria-hidden />
      {reply ? <span>Responder</span> : null}
    </ThreadConversationLink>
  );
}
