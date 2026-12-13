"use client";

import type { ProjectDto, ThreadDto } from "@repo/contracts";
import { Layers } from "lucide-react";
import Link from "next/link";
import { ProjectLine } from "@/components/projects/project-line";
import { agentRunStatusName } from "@/lib/agent-runs/run-list";
import { whenLabel } from "@/lib/notes/notes-model";
import { runCountLabel, threadTitle } from "@/lib/threads/thread-groups";
import { RunKindMark } from "../agent-runs/RunKindMark";
import { RunStatusIcon } from "../agent-runs/RunStatusIcon";
import parts from "../agent-runs/run-parts.module.css";
import styles from "./threads.module.css";

/**
 * Uma thread da lista, em duas linhas: o título e o status da última execução em cima; o projeto, a contagem de
 * execuções e o quando embaixo. A rotina que ainda não disparou não tem status. Leva ao detalhe da thread.
 */
export function ThreadRow({ thread, userId, project, now }: { thread: ThreadDto; userId: string; project?: ProjectDto; now: Date | null }) {
  const status = thread.status;
  const when = now ? whenLabel(thread.updatedAt, now) : "";
  return (
    <li className={styles.threadRow} data-situation={thread.situation ?? "none"}>
      <Link href={`/${userId}/execucoes/threads/${encodeURIComponent(thread.id)}`} className={styles.threadLink}>
        <span className={parts.rowTop}>
          <span className={parts.rowTitle} data-part="title">{threadTitle(thread)}</span>
          {status ? (
            <span className={parts.rowStatus} data-status={status}>
              {agentRunStatusName(status)}
              <RunStatusIcon status={status} phase={thread.phase} decorative />
            </span>
          ) : (
            <span className={styles.noStatus}>Aguardando o primeiro disparo</span>
          )}
        </span>
        <span className={parts.rowBottom}>
          <span className={parts.rowMeta}>
            {thread.lastRun ? <span className={parts.kind}><RunKindMark kind={thread.lastRun.kind} size={13.5} /></span> : null}
            {project ? <ProjectLine project={project} markFirst /> : null}
            <span className={parts.dot} aria-hidden>·</span>
            <span className={styles.count}><Layers width={13} height={13} aria-hidden />{runCountLabel(thread.runCount)}</span>
          </span>
          <span className={parts.when}>{when}</span>
        </span>
      </Link>
    </li>
  );
}
