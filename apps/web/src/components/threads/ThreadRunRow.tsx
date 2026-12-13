"use client";

import type { AgentRunDto, ThreadKind } from "@repo/contracts";
import Link from "next/link";
import { RunStatusIcon } from "@/components/agent-runs/RunStatusIcon";
import { durationLabel, runPhase, runTitle } from "@/lib/agent-runs/run-extras";
import { whenLabel } from "@/lib/notes/notes-model";
import { runExcerpt } from "@/lib/threads/thread-detail";
import { ThreadConversationLink } from "./ThreadConversationLink";
import styles from "./threads.module.css";

/**
 * Uma execucao na linha do tempo da thread, sem cartao: o icone do status, o `#n`, o titulo (leva ao detalhe da execucao),
 * uma linha de trecho (a pergunta, o erro ou a resposta), a hora e a duracao, e o caminho ate o momento dela na conversa ("Na conversa", ou "Responder" na que
 * aguarda a resposta).
 */
export function ThreadRunRow({ userId, threadId, kind, run, number, now }: {
  userId: string;
  threadId: string;
  kind: ThreadKind;
  run: AgentRunDto;
  number: number;
  now: Date | null;
}) {
  const excerpt = runExcerpt(run);
  const duration = durationLabel(run.startedAt, run.finishedAt);
  const when = now ? whenLabel(run.createdAt, now) : "";
  const awaiting = run.status === "awaiting_user";
  return (
    <li className={styles.timelineItem}>
      <span className={styles.timelineMark}><RunStatusIcon status={run.status} phase={runPhase(run)} size={16} /></span>
      <div className={styles.timelineBody}>
        <div className={styles.timelineHead}>
          <span className={styles.runNumber}>#{number}</span>
          <Link href={`/${userId}/execucoes/${run.id}`} className={styles.timelineTitle}>{runTitle(run)}</Link>
        </div>
        {excerpt ? <p className={styles.timelineExcerpt}>{excerpt}</p> : null}
        <div className={styles.timelineMeta}>
          <span>{duration ? `${when} · ${duration}` : when}</span>
          <ThreadConversationLink userId={userId} threadId={threadId} kind={kind} runId={run.id} reply={awaiting} className={styles.timelineLink}>
            {awaiting ? "Responder ↗" : "Na conversa ↗"}
          </ThreadConversationLink>
        </div>
      </div>
    </li>
  );
}
