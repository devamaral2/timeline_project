"use client";

import type { ThreadSituation } from "@repo/contracts";
import { CircleCheck, Clock, Eraser, Eye } from "lucide-react";
import { THREAD_CHOICES } from "@/lib/threads/thread-groups";
import styles from "./threads.module.css";

const ICONS = { awaiting_review: Eye, reserved: Clock, finished: CircleCheck } as const;

/**
 * Os controles da thread (ADR 0045): Aguardar revisão, Reservar, Finalizar e Limpar. Quem decide é a thread, não cada
 * execução. O botão da situação atual fica ligado (`aria-pressed`) e tocar nele de novo a limpa; "Limpar" devolve a thread
 * a Recentes (ou a Rotinas, quando é uma rotina).
 */
export function ThreadSituationControls({ situation, kind, disabled, onChoose }: {
  situation: ThreadSituation | null;
  kind: string;
  disabled?: boolean;
  onChoose: (next: Exclude<ThreadSituation, "routines"> | null) => void;
}) {
  const clearable = situation !== null && !(kind === "routine" && situation === "routines");
  return (
    <div className={styles.controls} role="group" aria-label="Decisão sobre a thread">
      {THREAD_CHOICES.map(({ situation: choice, label }) => {
        const Icon = ICONS[choice];
        const on = situation === choice;
        return (
          <button key={choice} type="button" className={styles.control} aria-pressed={on} disabled={disabled} onClick={() => onChoose(on ? null : choice)}>
            <Icon aria-hidden />
            {label}
          </button>
        );
      })}
      <button type="button" className={styles.control} disabled={disabled || !clearable} onClick={() => onChoose(null)}>
        <Eraser aria-hidden />
        Limpar
      </button>
    </div>
  );
}
