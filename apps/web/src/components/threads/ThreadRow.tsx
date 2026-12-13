"use client";

import type { ProjectDto, SetThreadSituationInput, ThreadDto } from "@repo/contracts";
import { Layers } from "lucide-react";
import Link from "next/link";
import { ProjectLine } from "@/components/projects/project-line";
import { agentRunStatusName } from "@/lib/agent-runs/run-list";
import { whenLabel } from "@/lib/notes/notes-model";
import { runCountLabel, threadTitle } from "@/lib/threads/thread-groups";
import { RunStatusIcon } from "../agent-runs/RunStatusIcon";
import parts from "../agent-runs/run-parts.module.css";
import { ThreadConversationLink } from "./ThreadConversationLink";
import { ThreadSituationMenu } from "./ThreadSituationMenu";
import styles from "./threads.module.css";

/**
 * Uma thread da lista, em tres colunas: o icone da situacao (abre a escolha), o meio (o titulo, o quando, o status e o projeto,
 * e uma linha de nota com a contagem de execucoes) e o balao da conversa. O meio leva ao detalhe da thread; o balao, a
 * conversa (o chat no turno, ou a leitura): os dois destinos nao se sobrepoem. A rotina que ainda nao disparou nao tem status.
 */
export function ThreadRow({ thread, userId, project, now, onChoose }: {
  thread: ThreadDto;
  userId: string;
  project?: ProjectDto;
  now: Date | null;
  onChoose: (thread: ThreadDto, next: SetThreadSituationInput["situation"]) => void;
}) {
  const status = thread.status;
  const when = now ? whenLabel(thread.updatedAt, now) : "";
  return (
    <li className={styles.threadRow} data-situation={thread.situation ?? "none"}>
      <ThreadSituationMenu thread={thread} onChoose={(next) => onChoose(thread, next)} />
      <Link href={`/${userId}/execucoes/threads/${encodeURIComponent(thread.id)}`} className={styles.threadLink}>
        <span className={styles.threadTitle} data-part="title">{threadTitle(thread)}</span>
        <span className={styles.threadMeta}>
          <span className={parts.when}>{when}</span>
          {status ? (
            <span className={parts.rowStatus} data-status={status}>
              {agentRunStatusName(status)}
              <RunStatusIcon status={status} phase={thread.phase} decorative />
            </span>
          ) : (
            <span className={styles.noStatus}>Aguardando o primeiro disparo</span>
          )}
          {project ? <ProjectLine project={project} markFirst /> : null}
        </span>
        <span className={styles.count}><Layers width={13} height={13} aria-hidden />{runCountLabel(thread.runCount)}</span>
      </Link>
      <ThreadConversationLink thread={thread} userId={userId} variant="balloon" />
    </li>
  );
}
