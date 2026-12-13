"use client";

import type { ProjectDto, SetThreadSituationInput, ThreadDetailDto } from "@repo/contracts";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import parts from "@/components/agent-runs/run-parts.module.css";
import { RunKindMark } from "@/components/agent-runs/RunKindMark";
import { RunStatusIcon } from "@/components/agent-runs/RunStatusIcon";
import { BackLink, DetailFact, DetailFacts, DetailFrame, DetailHeading, DetailMessage, DetailNav, DetailSection } from "@/components/detail/detail-parts";
import { requestHubOpen } from "@/components/hub/hub-open";
import { ProjectMark } from "@/components/projects/project-line";
import { durationLabel, runPhase, runTitle } from "@/lib/agent-runs/run-extras";
import { runKindMeta } from "@/lib/agent-runs/run-kinds";
import { agentRunStatusName } from "@/lib/agent-runs/run-list";
import { runStatusView } from "@/lib/agent-runs/run-status";
import { listProjects } from "@/lib/api/projects";
import { getThread, setThreadSituation } from "@/lib/api/threads";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { whenLabel } from "@/lib/notes/notes-model";
import { useNow } from "@/lib/tasks/use-now";
import { useOpenAgentRefresh } from "@/lib/tasks/use-open-agent-refresh";
import { isThreadRunning, runCountLabel, THREAD_GROUP_TITLES, threadTitle } from "@/lib/threads/thread-groups";
import { ThreadSituationControls } from "./ThreadSituationControls";
import styles from "./threads.module.css";

const REFRESH_MS = 3000;
const SITUATION_FAILURE = "Não foi possível guardar a decisão. Tente de novo.";

/**
 * Uma thread aberta (ADR 0045): o título, o projeto e o status da última execução; os controles de decisão (Aguardar
 * revisão, Reservar, Finalizar, Limpar), que valem para a thread inteira; e a lista das execuções dela, cada uma com o
 * próprio status e o caminho até o detalhe. A conversa e a tarefa agendada que deram origem à thread têm o seu atalho.
 */
export function ThreadDetailScreen({ userId, threadId }: { userId: string; threadId: string }) {
  const now = useNow();
  const [thread, setThread] = useState<ThreadDetailDto | null>(null);
  const [project, setProject] = useState<ProjectDto | undefined>();
  const [error, setError] = useState<"not_found" | "failed" | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setThread(await getThread(threadId));
      setError(null);
    } catch (failure) {
      setError((failure as { kind?: string }).kind === "not_found" ? "not_found" : "failed");
    }
  }, [threadId]);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    let cancelled = false;
    listProjects().then(
      (found) => !cancelled && setProject(found.find((candidate) => candidate.id === thread?.projectId)),
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [thread?.projectId]);

  usePullRefresh(load);
  useOpenAgentRefresh(Boolean(thread && isThreadRunning(thread)), load, REFRESH_MS);

  async function choose(next: SetThreadSituationInput["situation"]) {
    if (!thread) return;
    const before = thread;
    setSaving(true);
    setNotice(null);
    // A decisão vale na hora; se o servidor a recusa, volta ao que era.
    setThread({ ...thread, situation: next ?? (thread.kind === "routine" ? "routines" : null) });
    try {
      setThread(await setThreadSituation(thread.id, next));
    } catch {
      setThread(before);
      setNotice(SITUATION_FAILURE);
    } finally {
      setSaving(false);
    }
  }

  const back = <BackLink href={`/${userId}/execucoes`} label="Voltar às execuções" />;
  const frame = { leadLabel: "Resumo da thread", bodyLabel: "Execuções da thread" };

  if (!thread) {
    return (
      <DetailFrame {...frame} lead={<DetailNav label="Navegação da thread" back={back} title="Thread" />}>
        {error === "not_found" ? <DetailMessage alert>Thread não encontrada.</DetailMessage>
          : error ? <DetailMessage alert>Não foi possível carregar a thread. Tente novamente.</DetailMessage>
          : <DetailMessage>Carregando thread…</DetailMessage>}
      </DetailFrame>
    );
  }

  const { status } = thread;
  const group = thread.situation ? THREAD_GROUP_TITLES[thread.situation] : "Recentes";
  const runs = [...thread.runs].reverse();
  return (
    <DetailFrame
      {...frame}
      lead={
        <>
          <DetailNav label="Navegação da thread" back={back} title="Thread" />
          <DetailHeading
            eyebrow={status ? <span><RunStatusIcon status={status} phase={thread.phase} size={14} decorative /> {agentRunStatusName(status)} · {runCountLabel(thread.runCount)}</span> : <span>{runCountLabel(thread.runCount)}</span>}
            sans
          >
            {threadTitle(thread)}
          </DetailHeading>
          <ThreadSituationControls situation={thread.situation} kind={thread.kind} disabled={saving} onChoose={(next) => void choose(next)} />
          <DetailFacts label="Fatos da thread">
            {status ? (
              <DetailFact label="Status">
                <span><RunStatusIcon status={status} phase={thread.phase} size={14} decorative /> {runStatusView(status, thread.phase).longName}</span>
              </DetailFact>
            ) : null}
            <DetailFact label="Situação">{group}</DetailFact>
            <DetailFact label="Projeto">{project ? <span><ProjectMark project={project} /> {project.name}</span> : "Projeto padrão"}</DetailFact>
            <DetailFact label="Atividade">{now ? whenLabel(thread.updatedAt, now) : thread.updatedAt}</DetailFact>
          </DetailFacts>
          {thread.kind === "chat" || thread.kind === "routine" ? (
            <div className={styles.opens}>
              {thread.kind === "chat" ? <button type="button" className={styles.openChat} onClick={() => requestHubOpen({ conversation: { id: thread.id } })}>Abrir a conversa</button> : null}
              {thread.kind === "routine" ? <Link href={`/${userId}/execucoes/agendadas/${thread.id}`}>Abrir a tarefa agendada</Link> : null}
            </div>
          ) : null}
        </>
      }
    >
      {notice ? <DetailMessage alert>{notice}</DetailMessage> : null}
      <DetailSection title="Execuções" labelId="thread-runs" count={thread.runCount}>
        {runs.length === 0 ? (
          <p className={styles.noStatus}>Esta rotina ainda não disparou.</p>
        ) : (
          <ul className={styles.runList} aria-label="Execuções da thread">
            {runs.map((run) => {
              const duration = durationLabel(run.startedAt, run.finishedAt);
              const when = now ? whenLabel(run.createdAt, now) : "";
              return (
                <li key={run.id} className={styles.runItem}>
                  <Link href={`/${userId}/execucoes/${run.id}`} className={styles.runLink}>
                    <span className={styles.runTop}>
                      <span className={parts.rowTitle} data-part="title">{runTitle(run)}</span>
                      <span className={parts.rowStatus} data-status={run.status}>
                        {agentRunStatusName(run.status)}
                        <RunStatusIcon status={run.status} phase={runPhase(run)} decorative />
                      </span>
                    </span>
                    <span className={styles.runBottom}>
                      <span className={parts.kind}><RunKindMark kind={run.kind} size={13.5} />{runKindMeta(run.kind).label}</span>
                      <span className={parts.when}>{duration ? `${when} · ${duration}` : when}</span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </DetailSection>
    </DetailFrame>
  );
}
