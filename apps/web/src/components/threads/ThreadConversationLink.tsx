"use client";

import type { ThreadDto } from "@repo/contracts";
import { ArrowUpRight, MessageSquare } from "lucide-react";
import Link from "next/link";
import { requestHubOpen } from "@/components/hub/hub-open";
import { awaitsReply, threadTitle } from "@/lib/threads/thread-groups";
import { opensReading, threadConversationHref } from "@/lib/threads/thread-conversation";
import styles from "./threads.module.css";

/**
 * O atalho da conversa de uma thread, no momento atual (a ultima execucao): o balao da linha da lista e a seta da faixa Em
 * andamento. A thread de chat abre o chat (o painel do hub) no turno da execucao, sem sair da lista; as outras abrem a conversa
 * de leitura, rolada ate a execucao. Na thread de chat que parou numa pergunta o balao vira "Responder", em ambar, e o chat
 * abre com o foco no campo de mensagem. A rotina que ainda nao disparou nao tem conversa: nao desenha nada.
 */
export function ThreadConversationLink({ thread, userId, variant }: { thread: ThreadDto; userId: string; variant: "balloon" | "arrow" }) {
  const lastRun = thread.lastRun;
  if (!lastRun) return null;
  const title = threadTitle(thread);
  const chat = !opensReading(thread.kind);
  const reply = variant === "balloon" && chat && awaitsReply(thread);
  const label = variant === "arrow" ? `Abrir a conversa de “${title}”` : reply ? `Responder em “${title}”` : `Conversa de “${title}”`;
  const Icon = variant === "arrow" ? ArrowUpRight : MessageSquare;
  const content = (
    <>
      <Icon aria-hidden />
      {reply ? <span>Responder</span> : null}
    </>
  );
  const common = { className: styles.conversation, "data-variant": variant, "data-reply": reply ? "true" : "false", "aria-label": label } as const;
  if (chat) {
    return (
      <button type="button" {...common} onClick={() => requestHubOpen({ conversation: { id: thread.id, runId: lastRun.id, ...(reply ? { focus: true } : {}) } })}>
        {content}
      </button>
    );
  }
  return <Link href={threadConversationHref(userId, thread.id, lastRun.id)} {...common}>{content}</Link>;
}
