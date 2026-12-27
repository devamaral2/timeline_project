"use client";

import { type AgentRunDto, type ProjectDto, type TaskSituation, isOpenAgentRun } from "@repo/contracts";
import { ArrowUp, History, Plus, Square } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PanePanel, PaneTabs } from "@/components/agent-runs/PaneTabs";
import { RunStrip } from "@/components/agent-runs/RunStrip";
import { TaskSituationGlyph, situationNames } from "@/components/tasks/task-situation";
import { groupByDrawer, openRuns, settledRuns } from "@/lib/agent-runs/history";
import { hasSituation, useRunSituations } from "@/lib/agent-runs/run-situation";
import { appendTurn, dropTurn, readThread, startThread, useThread } from "@/lib/assistant/thread-store";
import { cancelAgentRun, createAgentRun, listAgentRuns } from "@/lib/api/agent-runs";
import { ApiRequestError, newIdempotencyKey } from "@/lib/api/client-request";
import { listProjects } from "@/lib/api/projects";
import { waitForContinuation } from "@/lib/external-writes/continuation";
import { toggledReviewChoice } from "@/lib/agent-chat/review-choice";
import { useOpenAgentRefresh } from "@/lib/tasks/use-open-agent-refresh";
import styles from "./assistant.module.css";
import { ChatTurn, type TurnInfo } from "./ChatTurn";

const REFRESH_MS = 3000;

/**
 * O assistente: a conversa contínua do usuário com o agente. Cada mensagem abre uma execução (`POST /api/agent-runs`) e
 * a resposta chega ao vivo pelo log dela; a conversa é a sequência dessas execuções. No topo, o histórico de execuções
 * (com o número das que esperam revisão), a faixa do que anda e "Nova conversa". As abas separam o que foi dito
 * (Conversa) do que o agente fez (Processo). Embaixo da última resposta, a pessoa marca a execução como revisada ou
 * guardada para depois. O campo vira "parar" enquanto o turno anda.
 */
export function AssistantScreen({ userId }: { userId: string }) {
  const thread = useThread();
  const [runs, setRuns] = useState<AgentRunDto[]>([]);
  const [projects, setProjects] = useState<ProjectDto[]>([]);
  const [projectId, setProjectId] = useState("");
  const [pane, setPane] = useState("conversa");
  const [infos, setInfos] = useState<Record<string, TurnInfo>>({});
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [notice, setNotice] = useState<{ text: string; alert?: boolean } | null>(null);
  // Uma chave por mensagem: repetir o envio (rede que caiu) devolve a mesma execução, não outra.
  const keyRef = useRef(newIdempotencyKey());
  const endRef = useRef<HTMLDivElement>(null);
  const awaited = useRef(new Set<string>());

  const load = useCallback(async () => {
    setRuns(await listAgentRuns());
  }, []);

  // A escolha da situação vai ao servidor; aceita, a lista é relida e passa a trazer o que ele guardou.
  const situations = useRunSituations(load);

  useEffect(() => {
    load().catch(() => {});
    // Toda execução tem projeto: o da pessoa (o pessoal) já vem escolhido, e quem quiser troca. Sem lista, o servidor põe o padrão.
    listProjects().then((found) => {
      setProjects(found);
      setProjectId((current) => current || found.find((project) => project.personal)?.id || "");
    }, () => {});
  }, [load]);

  const active = useMemo(() => openRuns(runs), [runs]);
  useOpenAgentRefresh(active.length > 0, load, REFRESH_MS);

  const onInfo = useCallback((runId: string, info: TurnInfo) => {
    setInfos((current) => {
      const before = current[runId];
      if (before && before.status === info.status && before.detail === info.detail && before.steps === info.steps && before.missing === info.missing) return current;
      return { ...current, [runId]: info };
    });
    if (info.missing) dropTurn(runId);
  }, []);

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // Decididos os pedidos de um turno (ADR 0095), a conversa dele continua num turno que o worker abre: ele entra aqui.
  const followContinuation = useCallback(async (asking: string, conversationId: string) => {
    const found = await waitForContinuation(conversationId, asking, {
      pollMs: REFRESH_MS,
      wanted: () => mounted.current && readThread().turns.includes(asking),
    });
    if (found?.turn.runId) appendTurn(found.turn.runId);
  }, []);

  const turns = thread.turns;
  const lastId = turns.at(-1) ?? null;
  const last = lastId ? infos[lastId] : undefined;
  // Pendente e o turno que o worker ainda conduz: a execucao que aguarda resposta nao trava o campo, e a resposta e o proximo turno.
  const pending = Boolean(lastId && last && last.status !== null && isOpenAgentRun(last.status));
  const steps = turns.reduce((sum, runId) => sum + (infos[runId]?.steps ?? 0), 0);
  // O que espera revisão são threads (ADR 0045): uma thread com várias execuções conta uma vez.
  const toReview = useMemo(() => new Set(groupByDrawer(settledRuns(runs), situations.situationOf).to_review.map((run) => run.threadId)).size, [runs, situations]);

  // A conversa desce até a última fala quando chega texto novo.
  const lastSeen = turns.length;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a contagem de turnos e o estado do último são o sinal.
  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: "end" });
  }, [lastSeen, pending]);

  async function send(event: FormEvent) {
    event.preventDefault();
    const prompt = text.trim();
    if (!prompt || sending || pending) return;
    setSending(true);
    setNotice(null);
    try {
      const created = await createAgentRun({ prompt, ...(projectId ? { projectId } : {}) }, { idempotencyKey: keyRef.current });
      keyRef.current = newIdempotencyKey();
      appendTurn(created.id);
      setText("");
      setPane("conversa");
      setRuns((current) => [created, ...current.filter((run) => run.id !== created.id)]);
    } catch (error) {
      setNotice({ text: sendFailure(error), alert: true });
    } finally {
      setSending(false);
    }
  }

  async function stop() {
    if (!lastId) return;
    setCancelling(true);
    try {
      const result = await cancelAgentRun(lastId);
      setNotice({ text: result.outcome === "requested" ? `Cancelamento pedido. O agente para em até ${Math.max(1, Math.ceil(result.maxLatencyMs / 1000))} s.` : "Execução interrompida." });
    } catch {
      setNotice({ text: "Não foi possível parar a execução. Tente de novo.", alert: true });
    } finally {
      setCancelling(false);
    }
  }

  const lastRun = lastId ? runs.find((run) => run.id === lastId) ?? infos[lastId]?.detail ?? null : null;
  const lastSituation: TaskSituation | null = lastRun && last?.status && hasSituation({ kind: lastRun.kind, status: last.status }) ? situations.situationOf({ ...lastRun, status: last.status }) : null;

  function review(choice: "reviewed" | "bookmarked") {
    if (!lastId || !lastSituation) return;
    const next = toggledReviewChoice(lastSituation, choice);
    void situations.set(lastId, next).then((saved) => saved || setNotice({ text: "Não foi possível guardar a condição. Tente de novo.", alert: true }));
    setNotice({ text: next === "to_review" ? "Conversa marcada para revisão" : `Conversa marcada como “${situationNames[next]}”` });
  }

  return (
    <main id="conteudo" className={styles.assistant}>
      <header className={styles.header}>
        <Link href={`/${userId}/execucoes`} className={styles.iconButton} aria-label={`Histórico de execuções (${toReview} para revisão)`} title="Histórico de execuções">
          <History aria-hidden />
          {toReview > 0 ? <span className={styles.badge} aria-hidden>{toReview}</span> : null}
        </Link>
        <h1 className={styles.title}>Assistente</h1>
        <button type="button" className={styles.iconButton} aria-label="Nova conversa" title="Nova conversa" onClick={() => { startThread([]); setInfos({}); setNotice({ text: "Nova conversa iniciada" }); }}>
          <Plus aria-hidden />
        </button>
      </header>

      <RunStrip runs={active} userId={userId} />

      <PaneTabs idPrefix="chat" label="Vista do chat" current={pane} onChange={setPane} panes={[{ id: "conversa", label: "Conversa" }, { id: "processo", label: "Processo", count: steps }]} />

      <div className={styles.scroll}>
        <PanePanel idPrefix="chat" id="conversa" current={pane}>
          {turns.length === 0 ? (
            <div className={styles.empty}>
              <h2>Do que você precisa?</h2>
              <p>Escreva o pedido embaixo. Cada pedido vira uma execução que você acompanha aqui, ao vivo, e depois encontra no histórico.</p>
            </div>
          ) : (
            turns.map((runId, index) => <ChatTurn key={runId} userId={userId} runId={runId} pane="conversa" number={index + 1} awaited={awaited} onInfo={onInfo} onSettled={followContinuation} />)
          )}
          {!pending && lastSituation ? (
            <fieldset className={styles.review} aria-label="Situação da conversa">
              <button type="button" className={styles.reviewButton} aria-pressed={lastSituation === "reviewed"} title="Marcar como revisada" aria-label="Marcar como revisada" onClick={() => review("reviewed")}>
                <TaskSituationGlyph situation="reviewed" size={19} decorative />
              </button>
              <button type="button" className={styles.reviewButton} aria-pressed={lastSituation === "bookmarked"} title="Guardar para depois" aria-label="Guardar para depois" onClick={() => review("bookmarked")}>
                <TaskSituationGlyph situation="bookmarked" size={19} decorative />
              </button>
            </fieldset>
          ) : null}
        </PanePanel>
        <PanePanel idPrefix="chat" id="processo" current={pane}>
          {turns.length === 0 ? <p className={styles.aside}>Nenhuma etapa registrada ainda.</p> : turns.map((runId, index) => <ChatTurn key={runId} userId={userId} runId={runId} pane="processo" number={index + 1} awaited={awaited} onInfo={onInfo} onSettled={followContinuation} />)}
        </PanePanel>
        <div ref={endRef} />
      </div>

      {notice ? <p className={styles.notice} role={notice.alert ? "alert" : "status"} data-tone={notice.alert ? "error" : undefined}>{notice.text}</p> : null}
      <form className={styles.composer} aria-label="Nova mensagem" onSubmit={(event) => void send(event)}>
        <input
          className={styles.input}
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="Diga ou escreva o que precisa"
          aria-label="Mensagem para o assistente"
          autoComplete="off"
          maxLength={20000}
        />
        <select className={styles.project} value={projectId} onChange={(event) => setProjectId(event.target.value)} aria-label="Projeto da execução">
          <option value="">Projeto padrão</option>
          {projects.map((project) => (
            <option key={project.id} value={project.id}>{project.name}</option>
          ))}
        </select>
        {pending ? (
          <button type="button" className={styles.send} aria-label="Parar" disabled={cancelling} onClick={() => void stop()}>
            <Square aria-hidden fill="currentColor" />
          </button>
        ) : (
          <button type="submit" className={styles.send} aria-label="Enviar" disabled={sending || text.trim() === ""}>
            <ArrowUp aria-hidden />
          </button>
        )}
      </form>
    </main>
  );
}

function sendFailure(error: unknown): string {
  if (error instanceof ApiRequestError) {
    if (error.userText) return error.userText;
    if (error.kind === "not_found") return "Esse projeto não existe mais. Escolha outro.";
    if (error.kind === "unavailable") return "O serviço de agentes está fora do ar. Tente de novo em instantes.";
    if (error.kind === "invalid_input") return "O pedido não foi aceito. Confira o texto e tente de novo.";
  }
  return "Não foi possível enviar a mensagem. Tente de novo.";
}
