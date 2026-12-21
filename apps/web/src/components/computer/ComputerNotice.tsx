"use client";

import { useState } from "react";
import type { Timeline } from "@/lib/agent-runs/timeline";
import { COMPUTER_TEXTS, waitingText } from "@/lib/computer/texts";
import { useReadOnly } from "@/lib/session/read-only-store";
import styles from "./computer.module.css";
import { useComputerPower } from "./use-computer-power";

type ConversationComputer = NonNullable<Timeline["computer"]>;

/** O pedido de ligar de novo, a partir da conversa: acompanha até ligar. */
function Retry() {
  const { power, retry } = useComputerPower(true, { retryFirst: true });
  if (power.kind === "failed") {
    return (
      <p className={styles.notice} role="status">
        {COMPUTER_TEXTS.noticeRetryFailed} <button type="button" className={styles.retry} onClick={retry}>{COMPUTER_TEXTS.retry}</button>
      </p>
    );
  }
  const text = power.kind === "ready" ? COMPUTER_TEXTS.noticeRetryReady : power.kind === "waiting" ? waitingText(power.awake, power.max) : COMPUTER_TEXTS.noticeWaking;
  return <p className={styles.notice} role="status">{text}</p>;
}

/** O que a conversa diz do computador que a execução pediu (ADR 0064): ligando, esperando vaga ou que não ligou. */
export function ComputerNotice({ computer }: { computer: ConversationComputer }) {
  const readOnly = useReadOnly();
  const [retrying, setRetrying] = useState(false);

  if (computer.state === "waking") return <p className={styles.notice} role="status">{COMPUTER_TEXTS.noticeWaking}</p>;
  if (computer.state === "waiting") {
    return <p className={styles.notice} role="status">{`${waitingText(computer.awake, computer.max)} ${COMPUTER_TEXTS.noticeRunResumes}`}</p>;
  }
  if (retrying) return <Retry />;
  return (
    <p className={styles.notice} role="status">
      {COMPUTER_TEXTS.noticeStartFailed}
      {/* O visitante do link da agenda não tem computador para ligar. */}
      {readOnly ? null : <button type="button" className={styles.retry} onClick={() => setRetrying(true)}>{COMPUTER_TEXTS.retry}</button>}
    </p>
  );
}
