"use client";

import { type AgentRunDetailDto, type AgentRunStatus, type ExternalWriteRequestDto, isOpenAgentRun, agentRunErrorText, CONTINUATION_TEXT } from "@repo/contracts";
import Link from "next/link";
import { type RefObject, useEffect } from "react";
import { RunProcess, processCount } from "@/components/agent-runs/RunProcess";
import { ComputerNotice } from "@/components/computer/ComputerNotice";
import { ScreenShortcut } from "@/components/computer/ScreenShortcut";
import { ExternalWriteCards, useExternalWrites, useSettledRuns } from "@/components/external-writes/external-writes";
import { noteTypeIcon } from "@/components/notes/NoteSheet";
import { TaskKindMark } from "@/components/tasks/task-kind-mark";
import { answerOf, askedOf, liveText, runPhase } from "@/lib/agent-runs/run-extras";
import { useAgentRun } from "@/lib/agent-runs/use-agent-run";
import { artifactTypeName, artifactVisualType } from "@/lib/artifacts/artifact-model";
import styles from "./assistant.module.css";

/** O que a conversa precisa saber de cada turno: onde ele está, o detalhe (a situação) e quantas linhas o processo tem. */
export interface TurnInfo {
  status: AgentRunStatus | null;
  detail: AgentRunDetailDto | null;
  steps: number;
  missing: boolean;
}

const NO_REQUESTS: readonly ExternalWriteRequestDto[] = [];

/**
 * Um turno da conversa: o pedido da pessoa, a resposta do agente (que aparece aos poucos, com o cursor, e é trocada
 * pela mensagem inteira quando ela chega), o que o turno criou e o caminho para a execução completa. Cada turno acompanha
 * a própria execução (o log pelas páginas e o stream). Na aba Processo, o mesmo turno mostra o que o agente fez.
 */
export function ChatTurn({ userId, runId, pane, number, awaited, onInfo, onSettled }: {
  userId: string;
  runId: string;
  pane: "conversa" | "processo";
  number: number;
  /** As execuções com pedido em aberto, guardadas fora do turno: ele remonta quando a aba troca. */
  awaited: RefObject<Set<string>>;
  onInfo: (runId: string, info: TurnInfo) => void;
  /** Os pedidos de aprovação deste turno foram decididos: a conversa dele vai continuar. */
  onSettled: (runId: string, conversationId: string) => void;
}) {
  const view = useAgentRun(runId);
  const { detail, timeline, status, error } = view;
  const steps = processCount(timeline);

  useEffect(() => {
    onInfo(runId, { status, detail, steps, missing: error === "not_found" });
  }, [runId, status, detail, steps, error, onInfo]);

  // Lidos nas duas abas: quem aprova pode ir ao Processo enquanto executa.
  const writes = useExternalWrites({ runId }, { refreshKey: status ?? "", expected: status === "awaiting_user" });
  // Só com o detalhe, que diz de que conversa o turno é.
  useSettledRuns(detail ? writes.requests : NO_REQUESTS, (asking) => {
    void view.refreshUpdates();
    if (detail?.conversationId) onSettled(asking, detail.conversationId);
  }, awaited);

  if (pane === "processo") {
    return (
      <section className={styles.turn} aria-label={`Processo do turno ${number}`}>
        <h2 className={styles.turnLabel}>Turno {number}</h2>
        {error ? <p className={styles.aside} role="alert">Não foi possível carregar este turno.</p> : <RunProcess timeline={timeline} />}
      </section>
    );
  }

  if (error) {
    return (
      <section className={styles.turn} aria-label={`Turno ${number}`}>
        <p className={styles.aside} role="alert">{error === "not_found" ? "Este turno não existe mais." : "Não foi possível carregar este turno."}</p>
      </section>
    );
  }

  // So a execucao que o worker conduz "pensa": a que aguarda resposta ja disse tudo o que tinha a dizer.
  const active = status !== null && isOpenAgentRun(status);
  const answer = answerOf(timeline);
  const phase = detail ? runPhase(detail) : null;
  const rawFailure = status === "failed" ? (timeline.finished?.error ?? detail?.error ?? "A execução falhou.") : null;
  const failure = agentRunErrorText(rawFailure) ?? rawFailure;
  // O turno que continua a conversa depois de uma decisão não tem fala da pessoa: o texto dele é do produto.
  const asked = detail && detail.prompt !== CONTINUATION_TEXT ? askedOf(detail, timeline) : "";
  const tasks = detail?.tasks ?? [];
  const artifacts = detail?.artifacts ?? [];

  return (
    <section className={styles.turn} aria-label={`Turno ${number}`} data-status={status ?? "loading"}>
      {asked ? <p className={styles.asked}>{asked}</p> : null}
      {answer ? <p className={styles.answer}>{answer}</p> : null}
      {!answer && timeline.pending ? <p className={`${styles.answer} ${styles.draft}`} data-draft>{timeline.pending}</p> : null}
      {active && !answer && !timeline.pending ? (
        <p className={styles.thinking} role="status">
          <span className={styles.dots} aria-hidden><i /><i /><i /></span>
          {liveText(phase, timeline) ?? (status === "queued" ? "Na fila…" : "Falando com o agente…")}
        </p>
      ) : null}
      {active && (answer || timeline.pending) && timeline.progress ? <p className={styles.progress}>{timeline.progress}</p> : null}
      {timeline.computer && (active || timeline.computer.state === "start_failed") ? <ComputerNotice computer={timeline.computer} /> : null}
      {active && (timeline.usesScreen || timeline.waitingScreen) ? <ScreenShortcut userId={userId} waiting={timeline.waitingScreen} /> : null}
      {failure ? <p role="alert" className={styles.failure}>{failure}</p> : null}
      <ExternalWriteCards writes={writes} />
      {status === "cancelled" && !answer ? <p className={styles.aside}>Execução interrompida.</p> : null}
      {tasks.length + artifacts.length > 0 ? (
        <ul className={styles.entities} aria-label="O que este turno produziu">
          {tasks.map((card) => (
            <li key={card.id}>
              <Link href={`/${userId}/tarefas/${card.id}`} className={styles.entity}>
                <TaskKindMark kind={card.kind} showCode={false} />
                <span className={styles.entityName}>{card.name}</span>
                <span className={styles.entityKind}>Tarefa</span>
              </Link>
            </li>
          ))}
          {artifacts.map((artifact) => {
            const Icon = noteTypeIcon(artifactVisualType(artifact));
            return (
              <li key={artifact.id}>
                <Link href={`/${userId}/notas/${artifact.id}`} className={styles.entity}>
                  <Icon width={17} height={17} aria-hidden />
                  <span className={styles.entityName}>{artifact.name}</span>
                  <span className={styles.entityKind}>{artifactTypeName(artifact)}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : null}
      {detail ? <Link href={`/${userId}/execucoes/${runId}`} className={styles.fullLink}>Ver execução completa</Link> : null}
    </section>
  );
}
