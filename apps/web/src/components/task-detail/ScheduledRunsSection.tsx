"use client";

import type { AgentTaskStatus } from "@repo/contracts";
import Link from "next/link";
import { DetailMessage, DetailSection } from "@/components/detail/detail-parts";
import { AgentStatusIcon } from "@/components/tasks/agent-status-icon";
import { scheduledRunStatusName } from "@/lib/tasks/scheduled-task";
import { momentLabel } from "@/lib/tasks/task-read-model";
import relations from "./task-relations.module.css";

export interface ScheduledRun {
  id: string;
  status: AgentTaskStatus;
  startedAt?: string;
  finishedAt?: string;
  /** Criada pelo "Executar agora" da prévia: não existe na API, então não tem detalhe. */
  simulated?: boolean;
}

/** A seção "Execuções": as subtarefas da agendada, da mais recente para a mais antiga. */
export function ScheduledRunsSection({ userId, runs, loading, failed }: { userId: string; runs: ScheduledRun[]; loading: boolean; failed: boolean }) {
  const ordered = [...runs].sort((a, b) => (b.startedAt ?? "").localeCompare(a.startedAt ?? ""));

  return (
    <DetailSection title="Execuções" count={loading ? undefined : ordered.length} labelId="scheduled-runs">
      {failed ? <DetailMessage alert>Algumas execuções não carregaram.</DetailMessage> : null}
      {loading ? <DetailMessage>Carregando execuções…</DetailMessage> : null}
      {!loading && ordered.length === 0 && !failed ? <DetailMessage>Nenhuma execução ainda.</DetailMessage> : null}
      {ordered.length > 0 ? (
        <ul className={relations.list} aria-labelledby="scheduled-runs">
          {ordered.map((run) => (
            <li key={run.id} className={relations.taskRow}>
              <AgentStatusIcon status={run.status} size={20} label={scheduledRunStatusName(run.status)} />
              {run.simulated ? (
                <span className={relations.taskBody}><RunText run={run} /></span>
              ) : (
                <Link href={`/${userId}/tarefas/${run.id}`} className={relations.taskBody}><RunText run={run} /></Link>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </DetailSection>
  );
}

function RunText({ run }: { run: ScheduledRun }) {
  return (
    <>
      <span className={relations.taskName}>{run.startedAt ? momentLabel(run.startedAt) : "Sem início"}</span>
      <span className={relations.taskMeta}>
        <span>{scheduledRunStatusName(run.status)}</span>
        {duration(run) ? <span>{duration(run)}</span> : null}
        {run.simulated ? <span>simulada</span> : null}
      </span>
    </>
  );
}

function duration(run: ScheduledRun): string | null {
  if (!run.startedAt || !run.finishedAt) return null;
  const seconds = Math.round((Date.parse(run.finishedAt) - Date.parse(run.startedAt)) / 1000);
  return seconds < 60 ? `${seconds} s` : `${Math.round(seconds / 60)} min`;
}
