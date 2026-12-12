"use client";

import { type ArtifactDto, type TaskCardDto, isFinishedAgentRun } from "@repo/contracts";
import { useState } from "react";
import {
  BackLink, DetailFact, DetailFacts, DetailFrame, DetailHeading, DetailMessage, DetailNav, DetailSection, LinkList, LinkRow, detailIcon,
} from "@/components/detail/detail-parts";
import { noteTypeIcon } from "@/components/notes/NoteSheet";
import { ProjectMark } from "@/components/projects/project-line";
import { agentStatusNames } from "@/components/tasks/agent-status-names";
import { taskStatusName } from "@/components/tasks/task-status-glyph";
import { visualForItemType } from "@/components/tasks/task-visuals";
import { agentRunStatusName } from "@/lib/agent-runs/run-list";
import { useAgentRun } from "@/lib/agent-runs/use-agent-run";
import { cancelAgentRun } from "@/lib/api/agent-runs";
import { artifactTypeLabel, artifactVisualType } from "@/lib/artifacts/artifact-model";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { whenLabel } from "@/lib/notes/notes-model";
import { useNow } from "@/lib/tasks/use-now";
import styles from "./agent-runs.module.css";
import { RunConversation } from "./RunConversation";
import { RunStatus } from "./RunStatus";

const TITLE_LIMIT = 90;

function cancelNotice(outcome: "cancelled" | "requested" | "finished", maxLatencyMs: number): string {
  if (outcome === "cancelled") return "Execução cancelada.";
  if (outcome === "finished") return "A execução já tinha terminado.";
  const seconds = Math.max(1, Math.ceil(maxLatencyMs / 1000));
  return `Cancelamento pedido. O agente para em até ${seconds} s.`;
}

/**
 * Uma execução de agente: o estado, a conversa montada pelo log (inteira pelas páginas, e depois ao vivo pelo stream a
 * partir do cursor), o cancelamento e as tarefas e os artefatos que ela criou, cada um com o link para o registro.
 * Recarregar a página no meio reconstrói tudo e segue de onde parou.
 */
export function AgentRunDetailScreen({ userId, runId }: { userId: string; runId: string }) {
  const now = useNow();
  const { detail, timeline, status, connection, error, refreshDetail } = useAgentRun(runId);
  const [cancelling, setCancelling] = useState(false);
  const [notice, setNotice] = useState<{ text: string; alert?: boolean } | null>(null);

  usePullRefresh(refreshDetail);

  const back = <BackLink href={`/${userId}/execucoes`} label="Voltar às execuções" />;
  const nav = <DetailNav label="Navegação da execução" back={back} title="Execução" />;
  const frame = { leadLabel: "Resumo da execução", bodyLabel: "Conteúdo da execução" };

  if (error || !detail || !status) {
    return (
      <DetailFrame {...frame} lead={nav}>
        {error === "not_found" ? <DetailMessage alert>Execução não encontrada.</DetailMessage>
          : error ? <DetailMessage alert>Não foi possível carregar a execução. Tente novamente.</DetailMessage>
          : <DetailMessage>Carregando execução…</DetailMessage>}
      </DetailFrame>
    );
  }

  const active = !isFinishedAgentRun(status);
  const failure = status === "failed" ? (timeline.finished?.error ?? detail.error) : null;
  const title = detail.prompt.length > TITLE_LIMIT ? `${detail.prompt.slice(0, TITLE_LIMIT).trimEnd()}…` : detail.prompt;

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

  return (
    <DetailFrame
      {...frame}
      lead={
        <>
          {nav}
          <DetailHeading eyebrow={<RunStatus status={status} />} sans>{title}</DetailHeading>
          <DetailFacts label="Fatos da execução">
            <DetailFact label="Status">{agentRunStatusName(status)}</DetailFact>
            <DetailFact label="Projeto">
              {detail.project ? <span><ProjectMark project={detail.project} /> {detail.project.name}</span> : "Sem projeto"}
            </DetailFact>
            <DetailFact label="Criada">{now ? whenLabel(detail.createdAt, now) : detail.createdAt}</DetailFact>
          </DetailFacts>
        </>
      }
    >
      {notice ? <DetailMessage alert={notice.alert}>{notice.text}</DetailMessage> : null}
      {failure ? <p role="alert" className={styles.failure}>{failure}</p> : null}

      {active ? (
        <div className={styles.actions}>
          <button type="button" className={styles.cancel} disabled={cancelling} onClick={() => void cancel()}>
            {cancelling ? "Cancelamento pedido" : "Cancelar execução"}
          </button>
        </div>
      ) : null}

      <DetailSection title="Conversa" labelId="run-conversation">
        {active ? (
          <p className={styles.live} role="status">
            {connection === "live" ? "Ao vivo" : connection === "reconnecting" ? "Reconectando…" : "Conectando…"}
          </p>
        ) : null}
        <RunConversation timeline={timeline} />
      </DetailSection>

      <DetailSection title="Tarefas criadas" labelId="run-tasks" count={detail.tasks.length || undefined}>
        {detail.tasks.length ? (
          <LinkList>{detail.tasks.map((card) => <TaskLink key={card.id} card={card} userId={userId} />)}</LinkList>
        ) : (
          <p className={styles.aside}>Nenhuma tarefa criada por esta execução.</p>
        )}
      </DetailSection>

      <DetailSection title="Artefatos criados" labelId="run-artifacts" count={detail.artifacts.length || undefined}>
        {detail.artifacts.length ? (
          <LinkList>{detail.artifacts.map((artifact) => <ArtifactLink key={artifact.id} artifact={artifact} userId={userId} />)}</LinkList>
        ) : (
          <p className={styles.aside}>Nenhum artefato criado por esta execução.</p>
        )}
      </DetailSection>
    </DetailFrame>
  );
}

function TaskLink({ card, userId }: { card: TaskCardDto; userId: string }) {
  const { Icon } = visualForItemType(card.kind);
  const status = card.actor === "agent" && card.status
    ? agentStatusNames[card.status as keyof typeof agentStatusNames]
    : taskStatusName("human", (card.status ?? null) as Parameters<typeof taskStatusName>[1]);
  return <LinkRow icon={<Icon {...detailIcon} />} title={card.name} sub={`Tarefa · ${status}`} href={`/${userId}/tarefas/${card.id}`} />;
}

function ArtifactLink({ artifact, userId }: { artifact: ArtifactDto; userId: string }) {
  const Icon = noteTypeIcon(artifactVisualType(artifact.type));
  return <LinkRow icon={<Icon {...detailIcon} />} title={artifact.name} sub={`Artefato · ${artifactTypeLabel(artifact.type)}`} href={`/${userId}/notas/${artifact.id}`} />;
}
