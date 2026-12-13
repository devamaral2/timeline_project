"use client";

import type { ProjectDto, SetThreadSituationInput, ThreadDetailDto } from "@repo/contracts";
import { Copy } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { RunStatusIcon } from "@/components/agent-runs/RunStatusIcon";
import {
  BackLink, DetailFact, DetailFacts, DetailFrame, DetailHeading, DetailMenu, DetailMessage, DetailNav, DetailSection, MenuItem, detailIcon,
} from "@/components/detail/detail-parts";
import { ProjectMark } from "@/components/projects/project-line";
import { durationLabel } from "@/lib/agent-runs/run-extras";
import { runStatusView } from "@/lib/agent-runs/run-status";
import { listProjects } from "@/lib/api/projects";
import { getThread, setThreadSituation } from "@/lib/api/threads";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { whenLabel } from "@/lib/notes/notes-model";
import { useNow } from "@/lib/tasks/use-now";
import { useOpenAgentRefresh } from "@/lib/tasks/use-open-agent-refresh";
import { blockNumber, opensReading, threadKindLabel } from "@/lib/threads/thread-conversation";
import { isThreadRunning, runCountLabel, threadTitle } from "@/lib/threads/thread-groups";
import { ThreadConversationLink } from "./ThreadConversationLink";
import { ThreadRunRow } from "./ThreadRunRow";
import { ThreadSituationChoice } from "./ThreadSituationChoice";
import styles from "./threads.module.css";

const REFRESH_MS = 3000;
const SITUATION_FAILURE = "Não foi possível guardar a decisão. Tente de novo.";

/**
 * Uma thread aberta (ADR 0045; spec 364, ticket 369): o titulo, a situacao no seletor do status da tarefa (vale para a thread
 * inteira), o caminho para a conversa ("Responder na conversa" no chat, "Abrir conversa" nas outras), o aviso quando o agente
 * parou numa pergunta, as Informacoes e as execucoes em linhas enxutas, da mais nova para a mais antiga, cada uma com o link
 * para o momento dela na conversa. O menu da barra copia o id da thread.
 */
export function ThreadDetailScreen({ userId, threadId }: { userId: string; threadId: string }) {
  const now = useNow();
  const [thread, setThread] = useState<ThreadDetailDto | null>(null);
  const [project, setProject] = useState<ProjectDto | undefined>();
  const [error, setError] = useState<"not_found" | "failed" | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ text: string; alert: boolean } | null>(null);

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
      setNotice({ text: SITUATION_FAILURE, alert: true });
    } finally {
      setSaving(false);
    }
  }

  async function copyId() {
    try {
      await navigator.clipboard.writeText(threadId);
      setNotice({ text: `ID copiado: ${threadId}`, alert: false });
    } catch {
      setNotice({ text: `ID da thread: ${threadId}`, alert: false });
    }
  }

  const back = <BackLink href={`/${userId}/execucoes`} label="Voltar às execuções" />;
  const menu = (
    <DetailMenu label="Mais ações">
      {(close) => <MenuItem icon={<Copy {...detailIcon} />} onClick={() => { close(); void copyId(); }}>Copiar ID da thread</MenuItem>}
    </DetailMenu>
  );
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
  const reads = opensReading(thread.kind);
  const lastRun = thread.runs.at(-1);
  const awaitingQuestion = status === "awaiting_user" ? (lastRun?.meta?.askUser?.question ?? "") : null;
  const runs = [...thread.runs].reverse();
  const duration = lastRun ? durationLabel(lastRun.startedAt, lastRun.finishedAt) : null;
  const activity = now ? whenLabel(thread.updatedAt, now) : thread.updatedAt;
  const conversation = { userId, threadId: thread.id, kind: thread.kind };
  return (
    <DetailFrame
      {...frame}
      lead={
        <>
          <DetailNav label="Navegação da thread" back={back} title="Thread">{menu}</DetailNav>
          <DetailHeading sans>{threadTitle(thread)}</DetailHeading>
          <div className={styles.situationRow}>
            <ThreadSituationChoice situation={thread.situation} kind={thread.kind} disabled={saving} onChoose={(next) => void choose(next)} />
          </div>
          {lastRun ? (
            <div className={styles.opens}>
              <ThreadConversationLink {...conversation} runId={reads ? undefined : lastRun.id} reply={!reads} className={styles.openConversation}>
                {reads ? "Abrir conversa" : "Responder na conversa"}
              </ThreadConversationLink>
            </div>
          ) : null}
          {awaitingQuestion !== null && lastRun ? (
            <section className={styles.askNotice} aria-label="Aguardando resposta do usuário">
              <p className={styles.askTitle}><RunStatusIcon status="awaiting_user" size={14} decorative /> Aguardando resposta do usuário</p>
              {awaitingQuestion ? <p className={styles.askQuestion}>{awaitingQuestion}</p> : null}
              <ThreadConversationLink {...conversation} runId={lastRun.id} reply className={styles.askReply}>Responder</ThreadConversationLink>
            </section>
          ) : null}
        </>
      }
    >
      {notice ? <DetailMessage alert={notice.alert}>{notice.text}</DetailMessage> : null}
      <DetailSection title="Informações" labelId="thread-info">
        <DetailFacts label="Informações da thread">
          {status ? (
            <DetailFact label="Status">
              <span className={styles.factStatus}><RunStatusIcon status={status} phase={thread.phase} size={14} decorative />{runStatusView(status, thread.phase).longName}</span>
            </DetailFact>
          ) : null}
          <DetailFact label="Tipo">{threadKindLabel(thread.kind, thread.runs)}</DetailFact>
          <DetailFact label="Projeto">{project ? <span><ProjectMark project={project} /> {project.name}</span> : "Projeto padrão"}</DetailFact>
          {lastRun ? (
            <DetailFact label="Conversa">
              <ThreadConversationLink {...conversation} className={styles.factLink}>Abrir conversa completa ({runCountLabel(thread.runCount)})</ThreadConversationLink>
            </DetailFact>
          ) : null}
          <DetailFact label="Atividade">{duration ? `${activity} · ${duration}` : activity}</DetailFact>
          {thread.kind === "routine" ? (
            <DetailFact label="Tarefa agendada"><Link href={`/${userId}/execucoes/agendadas/${thread.id}`} className={styles.factLink}>Abrir a tarefa agendada</Link></DetailFact>
          ) : null}
        </DetailFacts>
      </DetailSection>
      <DetailSection title="Execuções" labelId="thread-runs" count={thread.runCount}>
        {runs.length === 0 ? (
          <p className={styles.noStatus}>Esta rotina ainda não disparou.</p>
        ) : (
          <ol className={styles.timeline} aria-label="Execuções da thread">
            {runs.map((run, offset) => (
              <ThreadRunRow
                key={run.id}
                {...conversation}
                run={run}
                number={blockNumber({ runCount: thread.runCount, loaded: runs.length, index: runs.length - 1 - offset })}
                now={now}
              />
            ))}
          </ol>
        )}
      </DetailSection>
    </DetailFrame>
  );
}
