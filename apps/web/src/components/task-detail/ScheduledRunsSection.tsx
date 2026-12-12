"use client";

import type { ScheduledRunDto } from "@repo/contracts";
import Link from "next/link";
import { DetailMessage, DetailSection } from "@/components/detail/detail-parts";
import { AgentStatusIcon } from "@/components/tasks/agent-status-icon";
import { runDurationLabel, scheduledRunAttemptLabel, scheduledRunStatusName } from "@/lib/tasks/scheduled-task";
import { momentLabel } from "@/lib/tasks/task-read-model";
import relations from "./task-relations.module.css";

/** A seção "Execuções": as subtarefas da agendada, na ordem da API (da mais nova para a mais antiga). */
export function ScheduledRunsSection({ runHref, runs, loading }: { runHref: (runId: string) => string; runs: ScheduledRunDto[]; loading: boolean }) {
  return (
    <DetailSection title="Execuções" count={loading ? undefined : runs.length} labelId="scheduled-runs">
      {loading ? <DetailMessage>Carregando execuções…</DetailMessage> : null}
      {!loading && runs.length === 0 ? <DetailMessage>Nenhuma execução ainda.</DetailMessage> : null}
      {runs.length > 0 ? (
        <ul className={relations.list} aria-labelledby="scheduled-runs">
          {runs.map((run) => (
            <li key={run.id} className={relations.taskRow}>
              <AgentStatusIcon status={run.status} size={20} label={scheduledRunStatusName(run.status)} />
              <Link href={runHref(run.id)} className={relations.taskBody}><RunText run={run} /></Link>
            </li>
          ))}
        </ul>
      ) : null}
    </DetailSection>
  );
}

function RunText({ run }: { run: ScheduledRunDto }) {
  const duration = runDurationLabel(run.startedAt, run.finishedAt);
  return (
    <>
      <span className={relations.taskName}>{run.startedAt ? momentLabel(run.startedAt) : "Sem início"}</span>
      <span className={relations.taskMeta}>
        <span>{scheduledRunStatusName(run.status)}</span>
        {duration ? <span>{duration}</span> : null}
        <span>{scheduledRunAttemptLabel(run.attempt)}</span>
      </span>
    </>
  );
}
