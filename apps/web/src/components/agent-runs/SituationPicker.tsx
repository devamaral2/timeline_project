"use client";

import type { TaskSituation } from "@repo/contracts";
import { Check } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { TaskSituationGlyph } from "@/components/tasks/task-situation";
import { DRAWER_TITLES, HISTORY_DRAWERS } from "@/lib/agent-runs/history";
import styles from "./run-parts.module.css";

/**
 * O botão que abre o menu da situação de uma execução (Para revisão, Para depois, Revisadas). Os dois usos (o glifo
 * da linha do histórico e a pílula do detalhe) mudam só o rosto do botão: o menu, o teclado (Esc fecha e devolve o
 * foco) e o fechar ao clicar fora são os mesmos.
 */
export function SituationPicker({ current, title, onPick, align = "left", children, className }: {
  current: TaskSituation;
  /** O nome da execução, para o rótulo acessível do botão. */
  title: string;
  onPick: (situation: TaskSituation) => void;
  align?: "left" | "right";
  children: ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const root = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <span ref={root} className={styles.rowSituation}>
      <button
        ref={trigger}
        type="button"
        className={className ?? styles.glyphButton}
        aria-label={`${DRAWER_TITLES[current]}. Mudar a condição de “${title}”`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        {children}
      </button>
      {open ? (
        <div id={menuId} role="menu" aria-label="Condição de revisão" className={`${styles.popover} ${align === "right" ? styles.popoverRight : ""}`}>
          {HISTORY_DRAWERS.map((situation) => (
            <button
              key={situation}
              type="button"
              role="menuitemradio"
              aria-checked={current === situation}
              className={styles.popoverItem}
              onClick={() => {
                setOpen(false);
                if (situation !== current) onPick(situation);
                trigger.current?.focus();
              }}
            >
              <TaskSituationGlyph situation={situation} size={17} decorative />
              <span>{DRAWER_TITLES[situation]}</span>
              {current === situation ? <Check width={14} height={14} aria-hidden /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </span>
  );
}
