"use client";

import type { AgentRunDto, ProjectDto, TaskSituation } from "@repo/contracts";
import Link from "next/link";
import { ProjectLine } from "@/components/projects/project-line";
import { TaskSituationGlyph } from "@/components/tasks/task-situation";
import { durationLabel, runPhase, runTitle } from "@/lib/agent-runs/run-extras";
import { runKindMeta } from "@/lib/agent-runs/run-kinds";
import { agentRunStatusName } from "@/lib/agent-runs/run-list";
import { whenLabel } from "@/lib/notes/notes-model";
import { RunKindMark } from "./RunKindMark";
import { RunStatusIcon } from "./RunStatusIcon";
import { SituationPicker } from "./SituationPicker";
import styles from "./run-parts.module.css";

/**
 * Uma execução do histórico em duas linhas de altura fixa: o título e o status em cima; o tipo, o projeto, o motivo da
 * falha e o quando (com a duração) embaixo. À esquerda, o glifo da situação (que abre o menu) ou, nos registros
 * automáticos, um ponto sem ação. O título leva ao detalhe.
 */
export function RunHistoryRow({ run, userId, project, situation, reviewed, now, onSituation }: {
  run: AgentRunDto;
  userId: string;
  project?: ProjectDto;
  situation: TaskSituation | null;
  reviewed: boolean;
  now: Date | null;
  onSituation: (situation: TaskSituation) => void;
}) {
  const title = runTitle(run);
  const kind = runKindMeta(run.kind);
  const duration = durationLabel(run.startedAt, run.finishedAt);
  const when = now ? whenLabel(run.createdAt, now) : "";
  return (
    <li className={styles.row} data-reviewed={reviewed ? "true" : "false"}>
      {situation ? (
        <SituationPicker current={situation} title={title} onPick={onSituation}>
          <TaskSituationGlyph situation={situation} size={18} decorative />
        </SituationPicker>
      ) : (
        <span className={styles.inertDot} aria-hidden />
      )}
      <Link href={`/${userId}/execucoes/${run.id}`} className={styles.rowBody}>
        <span className={styles.rowTop}>
          <span className={styles.rowTitle} data-part="title">{title}</span>
          <span className={styles.rowStatus} data-status={run.status}>
            {agentRunStatusName(run.status)}
            <RunStatusIcon status={run.status} phase={runPhase(run)} decorative />
          </span>
        </span>
        <span className={styles.rowBottom}>
          <span className={styles.rowMeta}>
            <span className={styles.kind}><RunKindMark kind={run.kind} size={13.5} />{kind.label}</span>
            {project ? (
              <>
                <span className={styles.dot} aria-hidden>·</span>
                <ProjectLine project={project} markFirst />
              </>
            ) : null}
            {run.status === "failed" && run.error ? (
              <>
                <span className={styles.dot} aria-hidden>·</span>
                <span className={styles.rowOutcome} data-tone="error">{run.error}</span>
              </>
            ) : null}
          </span>
          <span className={styles.when}>{duration ? `${when} · ${duration}` : when}</span>
        </span>
      </Link>
    </li>
  );
}
