"use client";

import { type AgentRunDto, type ThreadDetailDto, agentRunErrorText, isOpenAgentRun } from "@repo/contracts";
import { useCallback, useEffect, useState } from "react";
import { RunConversation } from "@/components/agent-runs/RunConversation";
import { ComputerNotice } from "@/components/computer/ComputerNotice";
import { ScreenShortcut } from "@/components/computer/ScreenShortcut";
import { RunStatusIcon } from "@/components/agent-runs/RunStatusIcon";
import { BackLink, DetailFrame, DetailHeading, DetailMessage, DetailNav } from "@/components/detail/detail-parts";
import { requestHubOpen } from "@/components/hub/hub-open";
import { useMotionRouter } from "@/components/shell/navigation-motion";
import { durationLabel, runPhase } from "@/lib/agent-runs/run-extras";
import { agentRunStatusName } from "@/lib/agent-runs/run-list";
import { getThread } from "@/lib/api/threads";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { whenLabel } from "@/lib/notes/notes-model";
import { useNow } from "@/lib/tasks/use-now";
import { useOpenAgentRefresh } from "@/lib/tasks/use-open-agent-refresh";
import { isThreadRunning, threadTitle } from "@/lib/threads/thread-groups";
import {
  anchorRunIdOf, blockNumber, conversationStart, opensReading, replyOf, runAnchorId, threadKindLabel,
} from "@/lib/threads/thread-conversation";
import { useRunTimeline } from "@/lib/threads/use-run-timeline";
import styles from "./threads.module.css";

const REFRESH_MS = 3000;

/**
 * A conversa de leitura de uma thread que nao e chat (spec 364, D2): o titulo, a linha de status (o tipo e que e so
 * leitura) e, da execucao mais antiga para a mais nova, um bloco por execucao com a Conversa dela (a de `RunConversation`).
 * Nao ha campo de resposta. Cada bloco tem a ancora `#exec-<runId>`: o link rola ate ele e o destaca. A thread longa pagina
 * (as mais novas primeiro, "Mostrar anteriores" abre as outras). Uma thread de chat nao abre aqui: vai ao chat.
 */
export function ThreadConversationScreen({ userId, threadId }: { userId: string; threadId: string }) {
  const now = useNow();
  const router = useMotionRouter();
  const [thread, setThread] = useState<ThreadDetailDto | null>(null);
  const [error, setError] = useState<"not_found" | "failed" | null>(null);
  const [pages, setPages] = useState(1);
  const [target, setTarget] = useState<string | null>(null);
  // "Responder": o chat abre com o foco no campo de mensagem.
  const [reply, setReply] = useState(false);
  const [ready, setReady] = useState<ReadonlySet<string>>(new Set());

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
  usePullRefresh(load);
  useOpenAgentRefresh(Boolean(thread && isThreadRunning(thread)), load, REFRESH_MS);

  // A ancora e o `location.hash`: o Next nao redesenha quando so ele muda, entao a tela o escuta.
  useEffect(() => {
    const read = () => {
      setTarget(anchorRunIdOf(window.location.hash));
      setReply(replyOf(window.location.search));
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  // Uma thread de chat nunca abre a leitura: abre o chat com a conversa, no turno da execucao da ancora (e com o foco no
  // campo, no "Responder"), e deixa o detalhe da thread por baixo. O chat acha o turno pela execucao; sem ancora, abre no fim.
  const reads = thread ? opensReading(thread.kind) : true;
  const detailHref = `/${userId}/execucoes/threads/${encodeURIComponent(threadId)}`;
  const chatId = thread && !reads ? thread.id : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `target` e `reply` so mudam a leitura do endereco, que nao refaz o pedido.
  useEffect(() => {
    if (!chatId) return;
    requestHubOpen({ conversation: { id: chatId, ...(target ? { runId: target } : {}), ...(reply ? { focus: true } : {}) } });
    router.replace(detailHref);
    // O pedido sai uma vez, quando a thread de chat chega: a ancora e o "Responder" ja foram lidos nesse momento.
  }, [chatId, detailHref, router]);

  const runs = thread?.runs ?? [];
  const targetIndex = target ? runs.findIndex((run) => run.id === target) : -1;
  const targetReady = target !== null && ready.has(target);
  const start = conversationStart({ total: runs.length, pages, anchorIndex: targetIndex >= 0 ? targetIndex : null });
  const shown = thread && reads ? runs.slice(start) : [];
  const targetShown = target !== null && shown.some((run) => run.id === target);

  // Rola ate a execucao pedida quando ela esta na tela e de novo quando a conversa dela chega (o bloco cresce).
  const scrollId = target && targetShown ? runAnchorId(target) : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `targetReady` so refaz a rolagem quando a conversa do alvo chega.
  useEffect(() => {
    if (scrollId) document.getElementById(scrollId)?.scrollIntoView?.({ block: "start" });
  }, [scrollId, targetReady]);

  const markReady = useCallback((runId: string) => setReady((current) => (current.has(runId) ? current : new Set(current).add(runId))), []);

  const back = <BackLink href={detailHref} label="Voltar à thread" />;
  const frame = { leadLabel: "Resumo da conversa da thread", bodyLabel: "Conversa da thread" };

  if (!thread || !reads) {
    return (
      <DetailFrame {...frame} lead={<DetailNav label="Navegação da conversa" back={back} title="Conversa" />}>
        {error === "not_found" ? <DetailMessage alert>Thread não encontrada.</DetailMessage>
          : error ? <DetailMessage alert>Não foi possível carregar a conversa. Tente novamente.</DetailMessage>
          : !thread ? <DetailMessage>Carregando conversa…</DetailMessage>
          : <DetailMessage>Abrindo a conversa no chat…</DetailMessage>}
      </DetailFrame>
    );
  }

  return (
    <DetailFrame
      {...frame}
      lead={
        <>
          <DetailNav label="Navegação da conversa" back={back} title="Conversa" />
          <DetailHeading eyebrow={`${threadKindLabel(thread.kind, runs, thread.local)} · só leitura`} sans>{threadTitle(thread)}</DetailHeading>
        </>
      }
    >
      {runs.length === 0 ? (
        <p className={styles.noStatus}>Esta rotina ainda não disparou.</p>
      ) : (
        <>
          {start > 0 ? (
            <button type="button" className={styles.loadMore} onClick={() => setPages((current) => current + 1)}>Mostrar anteriores</button>
          ) : null}
          <ol className={styles.blocks} aria-label="Execuções da thread">
            {shown.map((run, offset) => (
              <RunBlock
                userId={userId}
                key={run.id}
                run={run}
                number={blockNumber({ runCount: thread.runCount, loaded: runs.length, index: start + offset })}
                now={now}
                current={run.id === target}
                onReady={markReady}
              />
            ))}
          </ol>
        </>
      )}
    </DetailFrame>
  );
}

/** Um bloco: "Execucao #n · hora", o status e a conversa daquela execucao. A ancora e o id do bloco. */
function RunBlock({ userId, run, number, now, current, onReady }: { userId: string; run: AgentRunDto; number: number; now: Date | null; current: boolean; onReady: (runId: string) => void }) {
  // Só a execução que o worker dirige (na fila ou rodando) muda o log sozinha; a que aguarda a resposta da pessoa não (ADR 0046).
  const active = isOpenAgentRun(run.status);
  const { timeline, loaded, failed } = useRunTimeline(run.id, run.status, active);
  useEffect(() => {
    if (loaded) onReady(run.id);
  }, [loaded, run.id, onReady]);

  const when = now ? whenLabel(run.createdAt, now) : "";
  const duration = durationLabel(run.startedAt, run.finishedAt);
  const answered = timeline.entries.some((entry) => entry.kind === "message" && entry.role === "assistant");
  return (
    <li id={runAnchorId(run.id)} className={styles.block} aria-label={`Execução #${number}`} aria-current={current ? "location" : undefined} data-target={current || undefined}>
      <div className={styles.blockHead}>
        <h2 className={styles.blockTitle}>Execução #{number}</h2>
        <span className={styles.blockWhen}>{duration ? `${when} · ${duration}` : when}</span>
        <span className={styles.blockStatus} data-status={run.status}>
          <RunStatusIcon status={run.status} phase={runPhase(run)} size={14} decorative />
          {agentRunStatusName(run.status)}
        </span>
      </div>
      {failed ? (
        <p role="alert" className={styles.blockNote}>Não foi possível carregar a conversa desta execução.</p>
      ) : !loaded ? (
        <p className={styles.blockNote}>Carregando conversa…</p>
      ) : (
        <>
          <RunConversation timeline={timeline} prompt={run.prompt} />
          {timeline.computer && (active || timeline.computer.state === "start_failed") ? <ComputerNotice computer={timeline.computer} /> : null}
          {active && (timeline.usesScreen || timeline.waitingScreen) ? <ScreenShortcut userId={userId} waiting={timeline.waitingScreen} /> : null}
          {run.status === "failed" && run.error ? <p role="alert" className={styles.blockNote}>{agentRunErrorText(run.error) ?? run.error}</p> : null}
          {!active && !answered && run.status !== "failed" ? <p className={styles.blockNote}>Sem resposta textual registrada.</p> : null}
        </>
      )}
    </li>
  );
}
