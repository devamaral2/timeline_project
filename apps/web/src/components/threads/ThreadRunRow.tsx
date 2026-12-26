"use client";

import type { AgentRunDto, ThreadKind } from "@repo/contracts";
import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { RunKindMark } from "@/components/agent-runs/RunKindMark";
import { RunStatusIcon } from "@/components/agent-runs/RunStatusIcon";
import { awaitingApprovalText } from "@/components/external-writes/external-writes";
import { durationLabel, runPhase, runTitle } from "@/lib/agent-runs/run-extras";
import { runKindMeta } from "@/lib/agent-runs/run-kinds";
import { whenLabel } from "@/lib/notes/notes-model";
import { ThreadConversationLink } from "./ThreadConversationLink";
import styles from "./threads.module.css";

/**
 * Uma execucao na linha do tempo da thread, sem cartao e em duas linhas: o icone do status, o `#n` e o pedido (leva ao detalhe
 * da execucao); embaixo, a hora, a duracao e o tipo da execucao (icone e nome). Na ponta direita, centrada nas duas linhas, a
 * seta para o momento dela na conversa (em ambar na que espera a pessoa). Com pedidos de aprovacao esperando (ADR 0095), diz
 * quantos e leva aos cartoes, no detalhe da execucao.
 */
export function ThreadRunRow({ userId, threadId, kind, run, number, now, approvals }: {
  userId: string;
  threadId: string;
  kind: ThreadKind;
  run: AgentRunDto;
  number: number;
  now: Date | null;
  approvals: number;
}) {
  const duration = durationLabel(run.startedAt, run.finishedAt);
  const when = now ? whenLabel(run.createdAt, now) : "";
  const awaiting = run.status === "awaiting_user";
  // Sem pergunta, o que ela espera e a aprovacao de um pedido, que nao se responde por texto.
  const asked = awaiting && Boolean(run.meta?.askUser?.question);
  const runKind = runKindMeta(run.kind);
  return (
    <li className={styles.timelineItem}>
      <span className={styles.timelineMark}><RunStatusIcon status={run.status} phase={runPhase(run)} size={18} /></span>
      <div className={styles.timelineBody}>
        <div className={styles.timelineHead}>
          <span className={styles.runNumber}>#{number}</span>
          <Link href={`/${userId}/execucoes/${run.id}`} className={styles.timelineTitle}>{runTitle(run)}</Link>
        </div>
        <div className={styles.timelineMeta}>
          <span>{duration ? `${when} · ${duration}` : when}</span>
          <span className={styles.runKind}><RunKindMark kind={run.kind} size={13} />{runKind.label}</span>
          {approvals > 0 ? <Link href={`/${userId}/execucoes/${run.id}`} className={styles.waiting}>{awaitingApprovalText(approvals)}</Link> : null}
        </div>
      </div>
      <ThreadConversationLink
        userId={userId}
        threadId={threadId}
        kind={kind}
        runId={run.id}
        reply={asked}
        className={`${styles.openIcon} ${styles.timelineGo}`}
        attributes={{ "aria-label": asked ? "Responder na conversa" : awaiting ? "Ver o pedido na conversa" : "Abrir na conversa", "data-reply": awaiting ? "true" : "false" }}
      >
        <ArrowUpRight aria-hidden />
      </ThreadConversationLink>
    </li>
  );
}
