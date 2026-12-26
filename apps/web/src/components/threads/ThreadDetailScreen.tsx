"use client";

import type { ProjectDto, SetThreadSituationInput, ThreadDetailDto } from "@repo/contracts";
import { scheduleLabel } from "@repo/timeline";
import { ArrowUpRight, CircleX, Clock, Copy, Pencil, Repeat } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { agendaRefreshEvent } from "@/components/agenda/agenda-refresh";
import { RunStatusIcon } from "@/components/agent-runs/RunStatusIcon";
import {
  BackLink, DetailFact, DetailFacts, DetailFrame, DetailHeading, DetailMenu, DetailMessage, DetailNav, DetailSection, MenuItem, MenuLink, detailIcon,
} from "@/components/detail/detail-parts";
import { usePendingApprovals } from "@/components/external-writes/external-writes";
import { ProjectMark } from "@/components/projects/project-line";
import { agentStatusNames } from "@/components/tasks/agent-status-names";
import { ACTIVATION_NOTICE, useActivateScheduledTask } from "@/components/tasks/use-activate-scheduled-task";
import { durationLabel } from "@/lib/agent-runs/run-extras";
import { runStatusView } from "@/lib/agent-runs/run-status";
import { listProjects } from "@/lib/api/projects";
import { deleteScheduledTask } from "@/lib/api/scheduled-tasks";
import { getThread, setThreadSituation } from "@/lib/api/threads";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { whenLabel } from "@/lib/notes/notes-model";
import { momentLabel } from "@/lib/tasks/task-read-model";
import { useNow } from "@/lib/tasks/use-now";
import { useOpenAgentRefresh } from "@/lib/tasks/use-open-agent-refresh";
import { blockNumber, opensReading } from "@/lib/threads/thread-conversation";
import { isThreadRunning, SITUATION_FAILURE, threadTitle } from "@/lib/threads/thread-groups";
import { scheduledEditHref } from "../agent-runs/scheduled/scheduled-routes";
import { CancelRoutineSheet } from "./CancelRoutineSheet";
import { ThreadConversationLink } from "./ThreadConversationLink";
import { ThreadRunRow } from "./ThreadRunRow";
import { ThreadSituationChoice } from "./ThreadSituationChoice";
import styles from "./threads.module.css";

const REFRESH_MS = 3000;
const CANCEL_FAILURE = "Não foi possível cancelar a rotina. Tente de novo.";
const REFRESH_FAILURE = "A rotina foi cancelada, mas não foi possível atualizar a thread. Puxe para atualizar.";

/**
 * Uma thread aberta (ADR 0045): o titulo e, sob ele, a situacao num seletor sem borda (vale para a thread inteira) e a seta para a
 * conversa. A tarefa agendada em pe (a rotina, ou a de uma vez que ainda nao disparou) no lugar do seletor tem a marca fixa
 * "Rotina" ("Agendada"), que nao se toca: a unica saida e "Cancelar rotina", que pede confirmacao. Segue o aviso quando o agente
 * parou numa pergunta, as Informacoes e as execucoes em duas linhas, da mais nova para a mais antiga, cada uma com a seta para o
 * momento dela na conversa. O menu da barra copia o id da thread e, na tarefa agendada, leva a editar.
 */
export function ThreadDetailScreen({ userId, threadId }: { userId: string; threadId: string }) {
  const now = useNow();
  const [thread, setThread] = useState<ThreadDetailDto | null>(null);
  const [project, setProject] = useState<ProjectDto | undefined>();
  const [error, setError] = useState<"not_found" | "failed" | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ text: string; alert: boolean } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  // A ordem de chegada das leituras nao e a ordem em que sairam: cada leitura leva um numero (`issued`) e so vale se for mais nova
  // que a ultima que valeu (`accepted`); a que chega depois de uma mais nova, ou de um cancelamento, e descartada, sucesso ou falha.
  const issued = useRef(0);
  const accepted = useRef(0);
  const accepts = useCallback((generation: number): boolean => {
    if (generation <= accepted.current) return false;
    accepted.current = generation;
    return true;
  }, []);

  const load = useCallback(async () => {
    const generation = ++issued.current;
    try {
      const read = await getThread(threadId);
      if (!accepts(generation)) return;
      setThread(read);
      setError(null);
    } catch (failure) {
      if (!accepts(generation)) return;
      setError((failure as { kind?: string }).kind === "not_found" ? "not_found" : "failed");
    }
  }, [threadId, accepts]);

  useEffect(() => {
    void load();
  }, [load]);

  // A tarefa ativada deixa de aguardar na hora; o proximo disparo vem da releitura.
  const activation = useActivateScheduledTask(threadId, async () => {
    setThread((current) => (current?.schedule ? { ...current, schedule: { ...current.schedule, awaitingActivation: false } } : current));
    await load();
  });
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

  const approvals = usePendingApprovals(thread?.runs.map((run) => `${run.id}:${run.status}`).join() ?? "");
  const reloadApprovals = approvals.reload;
  usePullRefresh(useCallback(async () => { await Promise.all([load(), reloadApprovals()]); }, [load, reloadApprovals]));
  useOpenAgentRefresh(Boolean(thread && isThreadRunning(thread)), load, REFRESH_MS);

  async function choose(next: SetThreadSituationInput["situation"]) {
    if (!thread) return;
    const before = thread;
    setSaving(true);
    setNotice(null);
    // A decisão vale na hora; se o servidor a recusa, volta ao que era.
    setThread({ ...thread, situation: next });
    try {
      setThread(await setThreadSituation(thread.id, next));
    } catch {
      setThread(before);
      setNotice({ text: SITUATION_FAILURE, alert: true });
    } finally {
      setSaving(false);
    }
  }

  // Cancelar a rotina tira o agendamento (o id da thread e o da tarefa agendada): a thread vai para Finalizadas e as execuções ficam.
  async function cancelRoutine() {
    setCancelling(true);
    setCancelError(null);
    try {
      await deleteScheduledTask(threadId);
      // Toda leitura que saiu antes do DELETE traz o agendamento de volta: nenhuma delas vale mais.
      accepted.current = issued.current;
      window.dispatchEvent(new Event(agendaRefreshEvent));
      // A rotina ja nao dispara: a tela passa a mostrar a thread cancelada na hora, sem esperar a releitura (que pode falhar).
      setThread((current) => (current ? { ...current, schedule: null, situation: "finished" } : current));
      setConfirming(false);
      const generation = ++issued.current;
      try {
        const read = await getThread(threadId);
        if (accepts(generation)) setThread(read);
      } catch {
        // A thread continua cancelada; so a releitura falhou (e a que ficou para tras nao avisa nada).
        if (generation === issued.current) setNotice({ text: REFRESH_FAILURE, alert: true });
      }
    } catch {
      setCancelError(CANCEL_FAILURE);
    } finally {
      setCancelling(false);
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
  const { schedule } = thread ?? { schedule: null };
  const menu = (
    <DetailMenu label="Mais ações">
      {(close) => (
        <>
          {schedule ? <MenuLink icon={<Pencil {...detailIcon} />} href={scheduledEditHref(userId, threadId)}>Editar rotina</MenuLink> : null}
          <MenuItem icon={<Copy {...detailIcon} />} onClick={() => { close(); void copyId(); }}>Copiar ID da thread</MenuItem>
        </>
      )}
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
  const once = schedule?.mode === "once";
  const mark = once ? "Agendada" : "Rotina";
  const waiting = schedule?.awaitingActivation === true;
  const statusName = waiting ? agentStatusNames.awaiting_activation : status ? runStatusView(status, thread.phase).longName : "Agendada";
  const projectFact = <DetailFact label="Projeto">{project ? <span><ProjectMark project={project} /> {project.name}</span> : "Projeto padrão"}</DetailFact>;
  return (
    <DetailFrame
      {...frame}
      lead={
        <>
          <DetailNav label="Navegação da thread" back={back} title={schedule ? mark : "Thread"}>{menu}</DetailNav>
          <DetailHeading sans>{threadTitle(thread)}</DetailHeading>
          <div className={styles.situationRow}>
            {schedule ? (
              <span className={styles.staticMark}>
                {once ? <Clock aria-hidden /> : <Repeat aria-hidden />}
                {mark}
              </span>
            ) : (
              <ThreadSituationChoice situation={thread.situation} disabled={saving} onChoose={(next) => void choose(next)} />
            )}
            {lastRun ? (
              <ThreadConversationLink {...conversation} runId={reads ? undefined : lastRun.id} className={styles.openIcon} attributes={{ "aria-label": "Abrir a conversa" }}>
                <ArrowUpRight aria-hidden />
              </ThreadConversationLink>
            ) : null}
          </div>
          {waiting ? (
            <section className={styles.askNotice} aria-label="Ativação da tarefa agendada">
              <p className={styles.askQuestion}>{ACTIVATION_NOTICE}</p>
              <button type="button" className={styles.activateNotice} disabled={activation.activating} onClick={() => void activation.activate()}>
                {activation.activating ? "Ativando…" : "Ativar"}
              </button>
              {activation.failure ? <p className={styles.activateFailure} role="alert">{activation.failure}</p> : null}
            </section>
          ) : null}
          {/* Sem pergunta, o que ela espera é a aprovação de um pedido (ADR 0095), que se decide no cartão e não por texto. */}
          {awaitingQuestion !== null && lastRun ? (
            <section className={styles.askNotice} aria-label={awaitingQuestion ? "Aguardando resposta do usuário" : "Aguardando sua aprovação"}>
              <p className={styles.askTitle}><RunStatusIcon status="awaiting_user" size={14} decorative /> {awaitingQuestion ? "Aguardando resposta do usuário" : "Aguardando sua aprovação"}</p>
              {awaitingQuestion ? <p className={styles.askQuestion}>{awaitingQuestion}</p> : null}
              <ThreadConversationLink {...conversation} runId={lastRun.id} reply={Boolean(awaitingQuestion)} className={styles.askReply}>{awaitingQuestion ? "Responder" : "Ver o pedido de aprovação"}</ThreadConversationLink>
            </section>
          ) : null}
        </>
      }
    >
      {notice ? <DetailMessage alert={notice.alert}>{notice.text}</DetailMessage> : null}
      <DetailSection title="Informações" labelId="thread-info">
        <DetailFacts label="Informações da thread">
          {status || schedule ? (
            <DetailFact label="Status">
              <span className={styles.factStatus} data-status={waiting ? "awaiting_activation" : status ?? undefined}>
                {status && !waiting ? <RunStatusIcon status={status} phase={thread.phase} size={14} decorative /> : null}
                {statusName}
              </span>
            </DetailFact>
          ) : null}
          {schedule ? (
            <>
              <DetailFact label="Agenda">{scheduleLabel(schedule.rule)}</DetailFact>
              {waiting ? null : <DetailFact label="Próximo disparo">{schedule.nextRunAt ? momentLabel(schedule.nextRunAt) : "—"}</DetailFact>}
              <DetailFact label="Agente">{schedule.agentName}</DetailFact>
              {projectFact}
            </>
          ) : (
            <>
              {projectFact}
              <DetailFact label="Atividade">{duration ? `${activity} · ${duration}` : activity}</DetailFact>
            </>
          )}
        </DetailFacts>
      </DetailSection>
      <DetailSection title="Execuções" labelId="thread-runs" count={thread.runCount}>
        {runs.length === 0 ? (
          <p className={styles.noStatus}>{schedule ? "Esta rotina ainda não disparou." : "Esta thread ainda não tem execuções."}</p>
        ) : (
          <ol className={styles.timeline} aria-label="Execuções da thread">
            {runs.map((run, offset) => (
              <ThreadRunRow
                key={run.id}
                {...conversation}
                run={run}
                number={blockNumber({ runCount: thread.runCount, loaded: runs.length, index: runs.length - 1 - offset })}
                now={now}
                approvals={approvals.requests.filter((request) => request.runId === run.id).length}
              />
            ))}
          </ol>
        )}
      </DetailSection>
      {schedule ? (
        <button type="button" className={styles.cancelRoutine} onClick={() => { setCancelError(null); setConfirming(true); }}>
          <CircleX aria-hidden />
          Cancelar rotina
        </button>
      ) : null}
      {confirming ? <CancelRoutineSheet busy={cancelling} error={cancelError} onConfirm={() => void cancelRoutine()} onClose={() => setConfirming(false)} /> : null}
    </DetailFrame>
  );
}
