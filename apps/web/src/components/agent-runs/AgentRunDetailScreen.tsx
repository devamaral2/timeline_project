"use client";

import Link from "next/link";
import { type ArtifactDto, type TaskCardDto, type TaskSituation, agentRunErrorText, agentRunModelError, isOpenAgentRun } from "@repo/contracts";
import { Copy, MessageSquare } from "lucide-react";
import { useState } from "react";
import {
  BackLink, DetailFact, DetailFacts, DetailFrame, DetailHeading, DetailMenu, DetailMessage, DetailNav, DetailSection, LinkList, LinkRow, MenuItem, detailIcon,
} from "@/components/detail/detail-parts";
import { RunExternalWrites } from "@/components/external-writes/external-writes";
import { noteTypeIcon } from "@/components/notes/NoteSheet";
import { ProjectMark } from "@/components/projects/project-line";
import { useMotionRouter } from "@/components/shell/navigation-motion";
import { TaskChoice } from "@/components/task-detail/TaskChoice";
import { TaskKindMark } from "@/components/tasks/task-kind-mark";
import { TaskSituationGlyph } from "@/components/tasks/task-situation";
import { taskStatusName } from "@/components/tasks/task-status-glyph";
import { refusalText } from "@/lib/agent-chat/chat-failures";
import { MODEL_SETTINGS_LINK_TEXT, modelSettingsHref } from "@/lib/agent-chat/model-settings";
import { startThread } from "@/lib/assistant/thread-store";
import { askedOf, durationLabel, liveText, runMeta, runPhase, runTitle } from "@/lib/agent-runs/run-extras";
import { isConversationKind, runKindMeta } from "@/lib/agent-runs/run-kinds";
import { agentRunStatusName } from "@/lib/agent-runs/run-list";
import { runStatusView } from "@/lib/agent-runs/run-status";
import { hasSituation, useRunSituations } from "@/lib/agent-runs/run-situation";
import { RUN_SITUATION_NAMES, RUN_SITUATION_OPTIONS } from "@/lib/agent-runs/run-situation-options";
import { useAgentRun } from "@/lib/agent-runs/use-agent-run";
import { cancelAgentRun, createAgentRun } from "@/lib/api/agent-runs";
import { newIdempotencyKey } from "@/lib/api/client-request";
import { artifactTypeName, artifactVisualType } from "@/lib/artifacts/artifact-model";
import { formatCacheLine, formatUsd } from "@/lib/agent-chat/cache-format";
import { runUsageToCacheSummary, spentOf } from "@/lib/agent-runs/timeline";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { whenLabel } from "@/lib/notes/notes-model";
import { SITUATION_FAILURE } from "@/lib/threads/thread-groups";
import { useNow } from "@/lib/tasks/use-now";
import styles from "./agent-runs.module.css";
import { PanePanel, PaneTabs } from "./PaneTabs";
import { RunConversation } from "./RunConversation";
import { ComputerNotice } from "@/components/computer/ComputerNotice";
import { ScreenShortcut } from "@/components/computer/ScreenShortcut";
import { RunKindBody } from "./RunKindBody";
import { RunKindMark } from "./RunKindMark";
import { processCount, RunProcess } from "./RunProcess";
import { RunStatusIcon } from "./RunStatusIcon";

function cancelNotice(outcome: "cancelled" | "requested" | "finished", maxLatencyMs: number): string {
  if (outcome === "cancelled") return "Execução cancelada.";
  if (outcome === "finished") return "A execução já tinha terminado.";
  const seconds = Math.max(1, Math.ceil(maxLatencyMs / 1000));
  return `Cancelamento pedido. O agente para em até ${seconds} s.`;
}

const tokens = (count: number) => (count >= 1000 ? `${(count / 1000).toFixed(1).replace(".", ",")}k` : String(count));

/**
 * Uma execução de agente, como no protótipo: o título, o estado e o que dá para fazer com ele (cancelar enquanto anda,
 * a situação de revisão depois), os fatos (tipo, projeto, tempo), o que ela produziu e, nas abas, a conversa e o
 * processo. O corpo próprio de cada tipo (deploy, agendada, transcrição, conteúdo salvo) vem de `RunKindBody`. A conversa
 * é montada pelo log (inteiro pelas páginas, e depois ao vivo pelo stream a partir do cursor): recarregar no meio
 * reconstrói tudo e segue de onde parou.
 */
export function AgentRunDetailScreen({ userId, runId }: { userId: string; runId: string }) {
  const now = useNow();
  const router = useMotionRouter();
  const { detail, timeline, status, connection, error, refreshDetail, refreshUpdates } = useAgentRun(runId);
  // A escolha vai ao servidor; aceita, o detalhe é relido (a falha da releitura deixa a escolha confirmada valendo).
  const situations = useRunSituations(() => refreshDetail(true));
  const [pane, setPane] = useState("conversa");
  const [cancelling, setCancelling] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [notice, setNotice] = useState<{ text: string; alert?: boolean } | null>(null);

  usePullRefresh(refreshDetail);

  const back = <BackLink href={`/${userId}/execucoes`} label="Voltar às execuções" />;
  const frame = { leadLabel: "Resumo da execução", bodyLabel: "Conteúdo da execução" };

  if (error || !detail || !status) {
    return (
      <DetailFrame {...frame} lead={<DetailNav label="Navegação da execução" back={back} title="Execução" />}>
        {error === "not_found" ? <DetailMessage alert>Execução não encontrada.</DetailMessage>
          : error ? <DetailMessage alert>Não foi possível carregar a execução. Tente novamente.</DetailMessage>
          : <DetailMessage>Carregando execução…</DetailMessage>}
      </DetailFrame>
    );
  }

  // Ativa para esta tela e a que o worker conduz (ao vivo, com Cancelar); a que aguarda resposta nao se cancela.
  const active = isOpenAgentRun(status);
  const phase = runPhase(detail);
  const kind = runKindMeta(detail.kind);
  const rawFailure = status === "failed" ? (timeline.finished?.error ?? detail.error) : null;
  const failure = agentRunErrorText(rawFailure) ?? rawFailure;
  const modelFailure = rawFailure ? agentRunModelError(rawFailure) : undefined;
  const title = runTitle(detail, { title: timeline.title, meta: runMeta(detail) });
  const situation = hasSituation({ kind: detail.kind, status }) ? situations.situationOf({ ...detail, status }) : null;
  const live = liveText(phase, timeline);
  const duration = durationLabel(detail.startedAt, detail.finishedAt);
  const producedCount = detail.tasks.length + detail.artifacts.length;
  const prompt = askedOf(detail, timeline);
  const model = timeline.answeredBy?.model ?? null;

  async function cancel() {
    setCancelling(true);
    try {
      const result = await cancelAgentRun(runId);
      setNotice({ text: cancelNotice(result.outcome, result.maxLatencyMs) });
      await refreshDetail();
    } catch {
      setNotice({ text: "Não foi possível pedir o cancelamento. Tente de novo.", alert: true });
      setCancelling(false);
    }
  }

  async function retry() {
    if (!detail) return;
    setRetrying(true);
    try {
      const created = await createAgentRun({ prompt: detail.prompt, ...(detail.projectId ? { projectId: detail.projectId } : {}) }, { idempotencyKey: newIdempotencyKey() });
      router.push(`/${userId}/execucoes/${created.id}`);
    } catch (cause) {
      setNotice({ text: refusalText(cause) ?? "Não foi possível tentar de novo. Tente mais tarde.", alert: true });
      setRetrying(false);
    }
  }

  function continueInChat() {
    startThread([runId]);
    router.push(`/${userId}/assistente`);
  }

  async function copyId() {
    try {
      await navigator.clipboard.writeText(runId);
      setNotice({ text: `ID copiado: ${runId}` });
    } catch {
      setNotice({ text: `ID da execução: ${runId}` });
    }
  }

  const menu = (
    <DetailMenu label="Mais ações">
      {(close) => (
        <>
          {isConversationKind(detail.kind) ? <MenuItem icon={<MessageSquare {...detailIcon} />} onClick={() => { close(); continueInChat(); }}>Continuar no chat</MenuItem> : null}
          <MenuItem icon={<Copy {...detailIcon} />} onClick={() => { close(); void copyId(); }}>Copiar ID da execução</MenuItem>
        </>
      )}
    </DetailMenu>
  );

  const spent = spentOf(timeline);
  return (
    <DetailFrame
      {...frame}
      lead={
        <>
          <DetailNav label="Navegação da execução" back={back} title="Execução">{menu}</DetailNav>
          <DetailHeading eyebrow={<span className={styles.eyebrowStatus}><RunStatusIcon status={status} phase={phase} size={14} decorative />{agentRunStatusName(status)}</span>} sans>{title}</DetailHeading>
          {active ? (
            <div className={styles.controlRow}>
              <p className={styles.live} role="status" data-live={connection === "live" ? "true" : undefined}>
                {status === "queued" ? (phase === "awaiting_transcription" ? "Esperando o transcritor" : "Na fila")
                  : connection === "live" ? "Ao vivo" : connection === "reconnecting" ? "Reconectando…" : "Conectando…"}
                {live && status !== "queued" ? <span className={styles.liveText}>{live}</span> : null}
              </p>
              <button type="button" className={styles.cancel} disabled={cancelling} onClick={() => void cancel()}>
                {cancelling ? "Cancelamento pedido" : "Cancelar execução"}
              </button>
            </div>
          ) : (
            <div className={styles.controlRow}>
              {situation ? (
                <TaskChoice<TaskSituation>
                  value={situation}
                  ariaLabel={`Situação: ${RUN_SITUATION_NAMES[situation]}. Trocar a situação de “${title}”`}
                  listLabel="Situação da execução"
                  options={RUN_SITUATION_OPTIONS.map((value) => ({ value, label: RUN_SITUATION_NAMES[value], icon: <TaskSituationGlyph situation={value} size={18} decorative /> }))}
                  trigger={<><TaskSituationGlyph situation={situation} size={18} decorative />{RUN_SITUATION_NAMES[situation]}</>}
                  onChange={(next) => void situations.set(runId, next).then((saved) => saved || setNotice({ text: SITUATION_FAILURE, alert: true }))}
                />
              ) : (
                <span className={styles.aside}>Registro automático</span>
              )}
            </div>
          )}
          <DetailFacts label="Fatos da execução">
            <DetailFact label="Status">
              <span className={styles.eyebrowStatus}><RunStatusIcon status={status} phase={phase} size={14} decorative />{runStatusView(status, phase).longName}</span>
            </DetailFact>
            <DetailFact label="Tipo">
              <span className={styles.kindFact}><RunKindMark kind={detail.kind} />{kind.label}{model ? <span className={styles.modelHint}>· {model}</span> : null}</span>
            </DetailFact>
            <DetailFact label="Thread">
              <Link href={`/${userId}/execucoes/threads/${encodeURIComponent(detail.threadId)}`}>Ver a thread</Link>
            </DetailFact>
            <DetailFact label="Projeto">
              {detail.project ? <span><ProjectMark project={detail.project} /> {detail.project.name}</span> : "Sem projeto"}
            </DetailFact>
            <DetailFact label="Tempo">
              {now ? `Criada ${whenLabel(detail.createdAt, now)}` : detail.createdAt}{duration && !active ? ` · durou ${duration}` : ""}
            </DetailFact>
          </DetailFacts>
        </>
      }
    >
      {notice ? <DetailMessage alert={notice.alert}>{notice.text}</DetailMessage> : null}
      {timeline.computer && (active || timeline.computer.state === "start_failed") ? <ComputerNotice computer={timeline.computer} /> : null}
      {active && (timeline.usesScreen || timeline.waitingScreen) ? <ScreenShortcut userId={userId} waiting={timeline.waitingScreen} /> : null}
      {failure ? (
        <div className={styles.failureBox}>
          <p role="alert" className={styles.failure}>{failure}</p>
          {modelFailure ? <Link href={modelSettingsHref(userId, modelFailure.code)} className={styles.cancel}>{MODEL_SETTINGS_LINK_TEXT}</Link> : null}
          <button type="button" className={styles.cancel} disabled={retrying} onClick={() => void retry()}>{retrying ? "Abrindo…" : "Tentar novamente"}</button>
        </div>
      ) : null}

      {/* Os pedidos de aprovação desta execução (ADR 0095): decide-se aqui ou na conversa. */}
      <RunExternalWrites runId={runId} refreshKey={status} waiting={status === "awaiting_user"} onSettled={refreshUpdates} />

      <RunKindBody userId={userId} run={detail} status={status} phase={phase} onChanged={refreshDetail} />

      {producedCount > 0 ? (
        <DetailSection title="Produziu" labelId="run-produced" count={producedCount}>
          <LinkList>
            {detail.tasks.map((card) => <TaskLink key={card.id} card={card} userId={userId} />)}
            {detail.artifacts.map((artifact) => <ArtifactLink key={artifact.id} artifact={artifact} userId={userId} />)}
          </LinkList>
        </DetailSection>
      ) : null}

      <PaneTabs idPrefix="run" label="Vista da execução" current={pane} onChange={setPane} panes={[{ id: "conversa", label: "Conversa" }, { id: "processo", label: "Processo", count: processCount(timeline) }]} />
      <PanePanel idPrefix="run" id="conversa" current={pane}>
        <RunConversation timeline={timeline} prompt={detail.prompt} />
        {!active && !timeline.entries.some((entry) => entry.kind === "message" && entry.role === "assistant") && status !== "failed" ? (
          <p className={styles.aside}>Sem resposta textual registrada.</p>
        ) : null}
        {isConversationKind(detail.kind) ? (
          <div>
            <button type="button" className={styles.cancel} onClick={continueInChat}>Continuar no chat</button>
          </div>
        ) : null}
      </PanePanel>
      <PanePanel idPrefix="run" id="processo" current={pane}>
        <RunProcess timeline={timeline} />
        <DetailFacts label="Dados da execução">
          <DetailFact label="ID"><span className={styles.mono}>{detail.id}</span></DetailFact>
          <DetailFact label="Pedido"><span>{prompt.length > 80 ? `${prompt.slice(0, 80).trimEnd()}…` : prompt}</span></DetailFact>
          {spent ? <DetailFact label="Uso"><span className={styles.mono}>{tokens(spent.inputTokens)} entrada · {tokens(spent.outputTokens)} saída{spent.costUsd > 0 ? ` · ${formatUsd(spent.costUsd)}` : ""}</span></DetailFact> : null}
          {timeline.usage ? (
            <DetailFact label="Cache">
              <span className={styles.mono}>
                {formatCacheLine(runUsageToCacheSummary(timeline.usage), now ? now.getTime() : Date.now(), true)}
              </span>
            </DetailFact>
          ) : null}
        </DetailFacts>
      </PanePanel>
    </DetailFrame>
  );
}

function TaskLink({ card, userId }: { card: TaskCardDto; userId: string }) {
  const status = taskStatusName("human", card.status ?? null);
  return <LinkRow icon={<TaskKindMark kind={card.kind} showCode={false} />} title={card.name} sub={`Tarefa · ${status}`} href={`/${userId}/tarefas/${card.id}`} />;
}

function ArtifactLink({ artifact, userId }: { artifact: ArtifactDto; userId: string }) {
  const Icon = noteTypeIcon(artifactVisualType(artifact));
  return <LinkRow icon={<Icon {...detailIcon} />} title={artifact.name} sub={`Artefato · ${artifactTypeName(artifact)}`} href={`/${userId}/notas/${artifact.id}`} />;
}
