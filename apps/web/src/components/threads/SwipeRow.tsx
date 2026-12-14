"use client";

import { motion } from "@repo/theme";
import { Archive, Bookmark, Eye, type LucideIcon } from "lucide-react";
import { type ComponentProps, type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react";
import type { SwipeAction, SwipeKind } from "@/lib/threads/thread-groups";
import styles from "./threads.module.css";

/** Quantos pixels o dedo anda antes de a linha decidir o eixo: na vertical a lista rola, na horizontal a linha desliza. */
export const SWIPE_LOCK_PX = 8;
/** Quanto a linha precisa andar para valer a acao ao soltar; abaixo disso ela volta ao lugar. */
export const SWIPE_THRESHOLD_PX = 96;
/** Depois do limite, a linha anda so uma fracao do que o dedo andou. */
const OVERSHOOT = 0.35;

const SYMBOLS: Record<SwipeKind, LucideIcon> = { finish: Archive, reserve: Bookmark, review: Eye };

/** O argumento do ponteiro que o React entrega aos handlers de uma div. */
type PointerArg = Parameters<NonNullable<ComponentProps<"div">["onPointerDown"]>>[0];
type Phase = "idle" | "drag" | "release" | "fly" | "collapse";
type Side = "left" | "right";

const reducedMotion = (): boolean => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** O quanto a linha anda para um dedo que andou `delta`: de ponta a ponta, com resistencia depois do limite. */
export function swipeOffset(delta: number): number {
  const distance = Math.abs(delta);
  const shown = distance > SWIPE_THRESHOLD_PX ? SWIPE_THRESHOLD_PX + (distance - SWIPE_THRESHOLD_PX) * OVERSHOOT : distance;
  return Math.sign(delta) * shown;
}

/**
 * Uma linha da lista de threads que desliza (spec das threads minimalistas, tela "Gestos na lista"). O gesto e por ponteiro
 * (toque e mouse): depois de poucos pixels o eixo se decide; na vertical a lista rola, na horizontal a linha acompanha o dedo e,
 * atras dela, do lado de onde ela sai, o simbolo da acao cresce. Soltando alem do limite, o simbolo pula e sai junto com a linha,
 * a linha fecha a altura e `onCommit` recebe a acao; soltando antes, a linha volta ao lugar. `toRight` e a acao do gesto para a
 * direita e `toLeft`, a do gesto para a esquerda; sem a acao daquele lado a linha nao anda para la. Sem nenhuma das duas (a
 * rotina) a linha e so uma linha. O toque abre o detalhe como sempre; depois de um arraste o clique que o ponteiro solta e engolido.
 */
export function SwipeRow({ toRight, toLeft, onCommit, children, ...rest }: {
  toRight: SwipeAction | null;
  toLeft: SwipeAction | null;
  onCommit: (action: SwipeAction) => void;
  children: ReactNode;
  "data-situation"?: string;
  "data-arrived"?: string;
}) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [offset, setOffset] = useState(0);
  const [side, setSide] = useState<Side>("right");
  const start = useRef<{ x: number; y: number; axis: "x" | "y" | null } | null>(null);
  const swallowClick = useRef(false);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const later = (ms: number, run: () => void) => {
    timers.current.push(setTimeout(run, ms));
  };
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const actionOf = (which: Side): SwipeAction | null => (which === "right" ? toRight : toLeft);
  const enabled = toRight !== null || toLeft !== null;

  function release() {
    start.current = null;
    if (reducedMotion()) {
      setOffset(0);
      setPhase("idle");
      return;
    }
    setPhase("release");
    setOffset(0);
    later(motion.swipeRelease, () => setPhase("idle"));
  }

  function commit(which: Side, action: SwipeAction) {
    start.current = null;
    setSide(which);
    if (reducedMotion()) {
      onCommit(action);
      return;
    }
    // O simbolo pula e sai com a linha; depois a linha fecha a altura; so entao a thread muda de grupo.
    setPhase("fly");
    later(motion.swipeFly, () => {
      setPhase("collapse");
      later(motion.swipeCollapse, () => onCommit(action));
    });
  }

  function onPointerDown(touch: PointerArg) {
    if (!enabled || phase === "fly" || phase === "collapse") return;
    if (touch.pointerType === "mouse" && touch.button !== 0) return;
    swallowClick.current = false;
    start.current = { x: touch.clientX, y: touch.clientY, axis: null };
  }

  function onPointerMove(touch: PointerArg) {
    const origin = start.current;
    if (!origin) return;
    const dx = touch.clientX - origin.x;
    const dy = touch.clientY - origin.y;
    if (origin.axis === null) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_LOCK_PX) return;
      if (Math.abs(dy) > Math.abs(dx)) {
        // Na vertical a lista rola e a linha nao participa mais deste toque.
        start.current = null;
        return;
      }
      origin.axis = "x";
      touch.currentTarget.setPointerCapture?.(touch.pointerId);
      setPhase("drag");
    }
    const which: Side = dx >= 0 ? "right" : "left";
    if (dx !== 0) setSide(which);
    setOffset(dx !== 0 && actionOf(which) ? swipeOffset(dx) : 0);
  }

  function onPointerUp(touch: PointerArg) {
    const origin = start.current;
    if (!origin || origin.axis !== "x") {
      start.current = null;
      return;
    }
    swallowClick.current = true;
    const dx = touch.clientX - origin.x;
    const which: Side = dx >= 0 ? "right" : "left";
    const action = actionOf(which);
    if (action && Math.abs(dx) >= SWIPE_THRESHOLD_PX) commit(which, action);
    else release();
  }

  function onPointerCancel() {
    if (start.current?.axis === "x") release();
    else start.current = null;
  }

  const shown = actionOf(side);
  const Mark = shown ? SYMBOLS[shown.kind] : null;
  const progress = Math.min(1, Math.abs(offset) / SWIPE_THRESHOLD_PX);
  const style = { "--swipe-offset": `${offset}px`, "--swipe-progress": progress } as CSSProperties;
  return (
    <li className={styles.swipe} data-phase={phase} data-side={side} style={style} {...rest}>
      <div className={styles.swipeBody}>
        {shown && Mark && phase !== "idle" ? (
          <span className={styles.swipeAction} data-kind={shown.kind} data-armed={progress >= 1 ? "true" : "false"} role="img" aria-label={shown.label}>
            <Mark aria-hidden />
          </span>
        ) : null}
        <div
          className={styles.swipeRow}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          onClickCapture={(click) => {
            if (!swallowClick.current) return;
            swallowClick.current = false;
            click.preventDefault();
            click.stopPropagation();
          }}
        >
          {children}
        </div>
      </div>
    </li>
  );
}
