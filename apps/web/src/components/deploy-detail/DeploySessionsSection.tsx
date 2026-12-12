"use client";

import type { DeployRunSnapshot, DeploySession, DeployStep } from "@repo/contracts";
import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { DetailSection, detailIcon } from "@/components/detail/detail-parts";
import {
  deployDurationLabel,
  deploySessionDurationMs,
  deploySessionProgress,
  deploySessionState,
  deploySessionStateLabel,
  deployStepDurationMs,
  deployStepStateLabel,
  openSessionId,
  selectedStepId,
  type DeploySessionState,
} from "@/lib/deploy/deploy-run-model";
import { useNow } from "@/lib/tasks/use-now";
import { DeployLogPanel } from "./DeployLogPanel";
import type { ReadDeployStepLog } from "./use-deploy-step-log";
import { DeployStepGlyph } from "./DeployStepGlyph";
import styles from "./deploy-detail.module.css";

const SESSION_GLYPH: Record<DeploySessionState, DeployStep["state"]> = { failed: "failed", running: "running", stopped: "stopped", passed: "passed", pending: "pending" };

/**
 * A seção "Sessões", `N/M` no título (as feitas e o total): uma gaveta por sessão do pipeline, com o glifo, o nome,
 * "estado · feitas/total etapas", a duração e a seta. Abre uma por vez; a que falhou, senão a que roda, vem aberta, até a
 * pessoa escolher outra. Aberta, mostra as etapas como linhas escolhíveis, e a que falhou (senão a que roda, senão a
 * última) vem escolhida (`aria-pressed`, como no desenho), e abaixo da lista vem o log da etapa escolhida.
 */
export function DeploySessionsSection({ taskId, run, readLog }: { taskId: string; run: DeployRunSnapshot; readLog?: ReadDeployStepLog }) {
  const now = useNow() ?? new Date(run.finishedAt ?? run.startedAt);
  // `undefined` é "a pessoa ainda não escolheu": a sessão aberta acompanha o pipeline. `null` é "fechou todas".
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const [stepPicked, setStepPicked] = useState<Readonly<Record<string, string>>>({});
  const open = picked === undefined ? openSessionId(run.sessions) : picked;
  const finished = run.sessions.filter((session) => deploySessionState(session) === "passed").length;

  return (
    <DetailSection title="Sessões" count={`${finished}/${run.sessions.length}`} labelId="deploy-sessions">
      <ol className={styles.sessions} aria-label="Sessões do deploy">
        {run.sessions.map((session) => (
          <SessionDrawer
            key={session.id}
            taskId={taskId}
            readLog={readLog}
            session={session}
            now={now}
            open={open === session.id}
            onToggle={() => setPicked(open === session.id ? null : session.id)}
            selected={stepPicked[session.id] ?? selectedStepId(session)}
            onSelect={(stepId) => setStepPicked((current) => ({ ...current, [session.id]: stepId }))}
          />
        ))}
      </ol>
    </DetailSection>
  );
}

function SessionDrawer({ taskId, readLog, session, now, open, onToggle, selected, onSelect }: {
  taskId: string; readLog?: ReadDeployStepLog; session: DeploySession; now: Date; open: boolean; onToggle: () => void; selected: string | null; onSelect: (stepId: string) => void;
}) {
  const state = deploySessionState(session);
  const duration = deploySessionDurationMs(session, now);
  const bodyId = `deploy-session-${session.id}`;
  const progress = deploySessionProgress(session);
  const chosen = session.steps.find((step) => step.id === selected);

  return (
    <li className={styles.session} data-state={state}>
      <button type="button" className={styles.sessionHead} aria-expanded={open} aria-controls={bodyId} onClick={onToggle}>
        <DeployStepGlyph state={SESSION_GLYPH[state]} />
        <span className={styles.sessionText}>
          <span className={styles.sessionName}>{session.title}</span>
          <span className={styles.sessionMeta}>{deploySessionStateLabel(state)} · {progress.done}/{progress.total} {progress.total === 1 ? "etapa" : "etapas"}</span>
        </span>
        <span className={styles.duration}>{duration === null ? "" : deployDurationLabel(duration)}</span>
        <ChevronDown {...detailIcon} className={styles.chevron} data-open={open || undefined} />
      </button>
      {open ? (
        <div id={bodyId}>
          <ul className={styles.steps} aria-label={`Etapas de ${session.title}`}>
            {session.steps.map((step) => (
              <StepRow key={step.id} step={step} now={now} selected={selected === step.id} onSelect={() => onSelect(step.id)} />
            ))}
          </ul>
          {chosen ? <DeployLogPanel key={chosen.id} taskId={taskId} step={chosen} readLog={readLog} /> : null}
        </div>
      ) : null}
    </li>
  );
}

function StepRow({ step, now, selected, onSelect }: { step: DeployStep; now: Date; selected: boolean; onSelect: () => void }) {
  const duration = deployStepDurationMs(step, now);

  return (
    <li>
      <button type="button" className={styles.step} data-state={step.state} aria-pressed={selected} onClick={onSelect}>
        <DeployStepGlyph state={step.state} />
        <span className={styles.stepText}>
          <span className={styles.stepName}>{step.name}</span>
          {step.note ? <span className={styles.stepNote}>{step.note}</span> : null}
        </span>
        <span className={styles.stepState} data-state={step.state}>{deployStepStateLabel(step.state)}</span>
        <span className={styles.duration}>{duration === null ? "" : deployDurationLabel(duration)}</span>
      </button>
    </li>
  );
}
