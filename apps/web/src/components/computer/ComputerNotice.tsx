"use client";

import { useState } from "react";
import { useReadOnly } from "@/lib/session/read-only-store";
import type { Timeline } from "@/lib/agent-runs/timeline";
import styles from "./computer.module.css";
import { useComputerPower } from "./use-computer-power";

type ConversationComputer = NonNullable<Timeline["computer"]>;

/** "3 de 3 computadores ligados"; sem os números, só a espera. */
export function waitingText(awake: number | undefined, max: number | undefined): string {
  return awake === undefined || max === undefined ? "Esperando vaga para ligar o computador." : `Esperando vaga: ${awake} de ${max} computadores ligados.`;
}

/** O pedido de ligar de novo, a partir da conversa: acompanha até ligar. */
function Retry() {
  const { power, retry } = useComputerPower(true, { retryFirst: true });
  if (power.kind === "failed") {
    return (
      <p className={styles.notice} role="status">
        O computador não ligou. <button type="button" className={styles.retry} onClick={retry}>Tentar de novo</button>
      </p>
    );
  }
  const text = power.kind === "ready" ? "O computador ligou. Peça de novo para o agente usá-lo." : power.kind === "waiting" ? waitingText(power.awake, power.max) : "O computador está ligando…";
  return <p className={styles.notice} role="status">{text}</p>;
}

/** O que a conversa diz do computador que a execução pediu (ADR 0064): ligando, esperando vaga ou que não ligou. */
export function ComputerNotice({ computer }: { computer: ConversationComputer }) {
  const readOnly = useReadOnly();
  const [retrying, setRetrying] = useState(false);

  if (computer.state === "waking") return <p className={styles.notice} role="status">O computador está ligando…</p>;
  if (computer.state === "waiting") {
    return <p className={styles.notice} role="status">{waitingText(computer.awake, computer.max)} A execução segue sozinha quando um deles dormir.</p>;
  }
  if (retrying) return <Retry />;
  return (
    <p className={styles.notice} role="status">
      O computador não ligou, e a resposta seguiu sem ele.
      {/* O visitante do link da agenda não tem computador para ligar. */}
      {readOnly ? null : <button type="button" className={styles.retry} onClick={() => setRetrying(true)}>Tentar de novo</button>}
    </p>
  );
}
