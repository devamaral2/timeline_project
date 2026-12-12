"use client";

import type { AgentRunDetailDto, AgentRunStatus } from "@repo/contracts";
import Link from "next/link";
import { DetailFact, DetailFacts, DetailMessage, DetailSection } from "@/components/detail/detail-parts";
import { DeployFailureSection } from "@/components/deploy-detail/DeployFailureSection";
import { DeployInfoSection } from "@/components/deploy-detail/DeployInfoSection";
import { DeployProgressSection } from "@/components/deploy-detail/DeployProgressSection";
import { DeploySessionsSection } from "@/components/deploy-detail/DeploySessionsSection";
import { useDeployRun } from "@/components/deploy-detail/use-deploy-run";
import { runMeta } from "@/lib/agent-runs/run-extras";
import { getAgentRunDeploy, getAgentRunDeployStepLog } from "@/lib/api/agent-runs";
import styles from "./agent-runs.module.css";

/**
 * O corpo próprio de cada tipo de execução, entre o cabeçalho e a conversa. Os tipos que viviam como tarefa de agente
 * (deploy, agendada, transcrição, conteúdo salvo, chat local) são desenhados aqui pelo `kind`; os que são só conversa
 * (conversa, agente geral, voz, edição) não têm corpo, a conversa e o processo bastam. Um tipo que a web não conhece
 * também fica sem corpo, e o detalhe segue funcionando.
 */
export function RunKindBody({ userId, run, status, phase, onChanged }: {
  userId: string;
  run: AgentRunDetailDto;
  status: AgentRunStatus;
  phase: string | null;
  onChanged: () => Promise<void>;
}) {
  switch (run.kind) {
    case "deploy":
      return <DeployBody runId={run.id} onChanged={onChanged} />;
    case "scheduled-run":
      return <ScheduledRunNote userId={userId} run={run} />;
    case "transcription":
      return <TranscriptionNote run={run} status={status} phase={phase} />;
    case "save-content":
      return <SavedContentNote run={run} />;
    case "local-chat-turn":
      return <LocalChatNote phase={phase} />;
    default:
      return null;
  }
}

/** O deploy que o pipeline relatou: o andamento, as informações, as sessões com o log de cada etapa e a falha. */
function DeployBody({ runId, onChanged }: { runId: string; onChanged: () => Promise<void> }) {
  const { run, load } = useDeployRun(runId, onChanged, getAgentRunDeploy);
  if (!run) {
    return load === "missing" ? <DetailMessage alert>Execução de deploy não encontrada.</DetailMessage>
      : load === "error" ? <DetailMessage alert>Não foi possível carregar o deploy desta execução. Tente novamente.</DetailMessage>
      : <DetailMessage>Carregando deploy…</DetailMessage>;
  }
  return (
    <>
      <DeployProgressSection run={run} />
      <DeployInfoSection run={run} />
      <DeploySessionsSection key={runId} taskId={runId} run={run} readLog={(stepId, offset) => getAgentRunDeployStepLog(runId, stepId, offset)} />
      <DeployFailureSection run={run} />
    </>
  );
}

/** A execução de uma tarefa agendada: de qual agendamento veio, com o caminho para gerenciá-lo e ver as outras execuções. */
function ScheduledRunNote({ userId, run }: { userId: string; run: AgentRunDetailDto }) {
  const meta = runMeta(run);
  const scheduleId = typeof meta.scheduledTaskId === "string" ? meta.scheduledTaskId : null;
  const attempt = typeof meta.attempt === "number" ? meta.attempt : null;
  return (
    <DetailSection title="Agendamento" labelId="run-schedule">
      <DetailFacts label="Agendamento da execução">
        <DetailFact label="Tarefa agendada">
          {scheduleId ? <Link className={styles.inlineLink} href={`/${userId}/execucoes/agendadas/${scheduleId}`}>Ver a tarefa agendada</Link> : "Execução agendada"}
        </DetailFact>
        {attempt ? <DetailFact label="Tentativa">{attempt}</DetailFact> : null}
      </DetailFacts>
      <p className={styles.aside}>Todas as tarefas agendadas ficam em <Link className={styles.inlineLink} href={`/${userId}/execucoes/agendadas`}>Agendadas</Link>.</p>
    </DetailSection>
  );
}

/** A transcrição de um vídeo: enquanto o serviço da máquina de casa não pega o pedido, a execução espera na fila. */
function TranscriptionNote({ run, status, phase }: { run: AgentRunDetailDto; status: AgentRunStatus; phase: string | null }) {
  const url = typeof runMeta(run).url === "string" ? (runMeta(run).url as string) : null;
  const text = status === "queued" && phase === "awaiting_transcription"
    ? "Esperando o transcritor da máquina de casa pegar o pedido. Ele pode demorar se o computador estiver desligado."
    : status === "running" ? "O transcritor está trabalhando neste vídeo."
    : status === "succeeded" ? "Transcrição entregue. O texto ficou no artefato abaixo."
    : status === "failed" ? "A transcrição não foi entregue." : "A transcrição foi cancelada.";
  return (
    <DetailSection title="Transcrição" labelId="run-transcription">
      <p className={styles.aside}>{text}</p>
      {url ? <DetailFacts label="Vídeo"><DetailFact label="Vídeo"><a className={styles.inlineLink} href={url} target="_blank" rel="noreferrer">{url}</a></DetailFact></DetailFacts> : null}
    </DetailSection>
  );
}

/** O conteúdo guardado pela extensão: um registro automático, sem conversa nem revisão. */
function SavedContentNote({ run }: { run: AgentRunDetailDto }) {
  const url = typeof runMeta(run).url === "string" ? (runMeta(run).url as string) : null;
  return (
    <DetailSection title="Conteúdo salvo" labelId="run-saved">
      <p className={styles.aside}>A página foi convertida em markdown e anexada à tarefa do dia. Não há o que revisar aqui.</p>
      {url ? <DetailFacts label="Origem"><DetailFact label="Origem"><a className={styles.inlineLink} href={url} target="_blank" rel="noreferrer">{url}</a></DetailFact></DetailFacts> : null}
    </DetailSection>
  );
}

/** Um turno da conversa com o Claude Code da máquina da pessoa: a API só o registra, quem responde é o desktop. */
function LocalChatNote({ phase }: { phase: string | null }) {
  return (
    <DetailSection title="Chat local" labelId="run-local">
      <p className={styles.aside}>Conversa com o Claude Code do seu computador, registrada pelo aplicativo desktop.{phase ? ` Situação do turno: ${phase}.` : ""}</p>
    </DetailSection>
  );
}
