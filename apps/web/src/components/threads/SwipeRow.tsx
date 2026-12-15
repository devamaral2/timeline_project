"use client";

import { motion } from "@repo/theme";
import { Archive, Bookmark, Check, Circle, Eye, type LucideIcon, X } from "lucide-react";
import { type ComponentProps, type CSSProperties, type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import styles from "./SwipeRow.module.css";

/** Quantos pixels o dedo anda antes de a linha decidir o eixo: na vertical a lista rola, na horizontal a linha desliza. */
export const SWIPE_LOCK_PX = 8;
/** Quanto a linha precisa andar para valer a acao ao soltar; abaixo disso ela volta ao lugar. */
export const SWIPE_THRESHOLD_PX = 96;
/** Quanto tempo o dedo para alem do limite para a linha abrir as escolhas ("segurar e escolher"). */
export const SWIPE_HOLD_MS = 400;
/** Ate onde a linha abre quando o dedo segura: o espaco das duas escolhas. */
export const SWIPE_OPEN_PX = 184;
/** O dedo "parado" ainda pode mexer um pouco sem reiniciar a espera. */
const HOLD_JITTER_PX = 6;
/** Depois do limite, a linha anda so uma fracao do que o dedo andou. */
const OVERSHOOT = 0.35;

/**
 * Os desenhos que a acao pode ter atras da linha: finalizar, reservar e revisar sao das threads; feito, reservar (a tarefa),
 * cancelar e reabrir sao das tarefas (lista e agenda).
 */
export type SwipeSymbolKind = "finish" | "reserve" | "review" | "done" | "reserveTask" | "cancel" | "reopen";

const SYMBOLS: Record<SwipeSymbolKind, LucideIcon> = {
  finish: Archive,
  reserve: Bookmark,
  review: Eye,
  done: Check,
  reserveTask: Bookmark,
  cancel: X,
  reopen: Circle,
};

/** O que o `SwipeRow` precisa saber de uma acao; quem usa acrescenta o que a tela precisa para gravar. */
export interface SwipeActionBase {
  kind: SwipeSymbolKind;
  label: string;
  /** A linha volta ao lugar depois de escolher, em vez de sair voando e fechar (o Feito na agenda). */
  returns?: boolean;
}

/** O argumento do ponteiro que o React entrega aos handlers de uma div. */
type PointerArg = Parameters<NonNullable<ComponentProps<"div">["onPointerDown"]>>[0];
type Phase = "idle" | "drag" | "open" | "release" | "fly" | "collapse";
type Side = "left" | "right";

const reducedMotion = (): boolean => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** O quanto a linha anda para um dedo que andou `delta`: de ponta a ponta, com resistencia depois do limite. */
export function swipeOffset(delta: number): number {
  const distance = Math.abs(delta);
  const shown = distance > SWIPE_THRESHOLD_PX ? SWIPE_THRESHOLD_PX + (distance - SWIPE_THRESHOLD_PX) * OVERSHOOT : distance;
  return Math.sign(delta) * shown;
}

/**
 * Uma linha de lista que desliza (spec das threads minimalistas e dos status de tarefa, telas "Gestos"). O gesto e por ponteiro
 * (toque e mouse): depois de poucos pixels o eixo se decide; na vertical a lista rola, na horizontal a linha acompanha o dedo e,
 * atras dela, do lado de onde ela sai, o simbolo da acao cresce. Soltando alem do limite, o simbolo pula e sai junto com a linha,
 * a linha fecha a altura e `onCommit` recebe a acao; soltando antes, a linha volta ao lugar. `toRight` e a acao do gesto para a
 * direita e `toLeft`, a do gesto para a esquerda; sem a acao daquele lado a linha nao anda para la. Sem nenhuma das duas (a
 * rotina, a sessao somente leitura) a linha e so uma linha. O toque abre o detalhe como sempre; depois de um arraste o clique que
 * o ponteiro solta e engolido.
 *
 * Segurar e escolher (`hold`, so para a direita): com o dedo parado alem do limite por `SWIPE_HOLD_MS`, a linha abre ate
 * `SWIPE_OPEN_PX` e mostra as duas escolhas; o toque numa delas vale como a acao, e tocar fora, na linha ou deslizar de volta
 * fecha sem mudar nada. Uma acao com `returns` faz a linha voltar ao lugar em vez de sair (o Feito na agenda).
 *
 * O gesto sempre termina: o ponteiro solto fora da linha (o mouse sai dela antes de o eixo se decidir) e o cancelamento tambem
 * chegam por ouvintes no documento enquanto o dedo esta embaixo. A acao aceita nao depende da vida da linha: se ela sai da tela
 * durante o voo ou o fechamento (o grupo foi recolhido, a tela mudou), `onCommit` roda na hora em vez de se perder.
 *
 * Sem ponteiro: o teclado e a leitura de tela tem o mesmo caminho do gesto. Com o foco na linha, Alt+Shift+seta para a direita
 * ou para a esquerda faz a acao daquele lado; Alt+Shift+seta para baixo abre as duas escolhas de segurar (Esc as fecha). O
 * primeiro foco da linha traz as teclas em `aria-keyshortcuts` e a descricao de cada uma em `aria-describedby`.
 */
export function SwipeRow<A extends SwipeActionBase>({ toRight, toLeft, hold, onCommit, labelled = false, variant = "thread", style, children, after, ...rest }: {
  toRight: A | null;
  toLeft: A | null;
  /** As duas escolhas de segurar, na ordem da tela. Sem elas, so soltar vale. */
  hold?: readonly [A, A];
  onCommit: (action: A) => void;
  /** Escreve o nome da acao ao lado do simbolo (as tarefas). */
  labelled?: boolean;
  /** `task` tira o respiro proprio da linha: o conteudo traz o dele. */
  variant?: "thread" | "task";
  style?: CSSProperties;
  children: ReactNode;
  /**
   * O que fica embaixo da linha e **nao** desliza: nem o gesto nem as teclas dela chegam aqui (a gaveta das subtarefas, cujo
   * arraste nao pode mudar o status da principal). Sai e fecha junto com a linha, na mesma largura.
   */
  after?: ReactNode;
  "data-situation"?: string;
  "data-arrived"?: string;
  "data-fresh"?: string | boolean;
}) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [offset, setOffset] = useState(0);
  const [side, setSide] = useState<Side>("right");
  /** A acao que saiu voando: o simbolo atras da linha e o dela, mesmo quando veio de uma escolha de segurar. */
  const [flying, setFlying] = useState<A | null>(null);
  const root = useRef<HTMLLIElement>(null);
  const start = useRef<{ x: number; y: number; axis: "x" | "y" | null } | null>(null);
  /** O ponteiro que iniciou o gesto: outro dedo (ou o mouse) soltando em qualquer lugar nao o conclui nem o mexe. */
  const activePointer = useRef<number | undefined>(undefined);
  const swallowClick = useRef(false);
  const opened = useRef(false);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdAnchor = useRef<number | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  /** A acao aceita que ainda espera o fim da animacao para ser entregue; sai daqui exatamente uma vez. */
  const pending = useRef<A | null>(null);
  const commitNow = useRef(onCommit);
  commitNow.current = onCommit;
  /** Os tratadores da renderizacao mais recente, para os ouvintes do documento nao ficarem com valores velhos. */
  const latest = useRef({ up: (_up: { clientX: number; pointerId: number }) => {}, cancel: () => {} });
  const stopListening = useRef<(() => void) | null>(null);
  const focusChoice = useRef(false);
  const hintId = useId();
  const later = (ms: number, run: () => void) => {
    timers.current.push(setTimeout(run, ms));
  };
  function deliver() {
    const action = pending.current;
    pending.current = null;
    if (action) commitNow.current(action);
  }
  useEffect(() => () => {
    // So a animacao morre com a linha: a acao ja aceita e entregue agora, nao some junto com os timers.
    timers.current.forEach(clearTimeout);
    if (holdTimer.current) clearTimeout(holdTimer.current);
    stopListening.current?.();
    deliver();
  }, []);

  const actionOf = (which: Side): A | null => (which === "right" ? toRight : toLeft);
  const enabled = toRight !== null || toLeft !== null;
  const canHold = hold !== undefined && toRight !== null;

  function clearHold() {
    if (holdTimer.current) clearTimeout(holdTimer.current);
    holdTimer.current = null;
    holdAnchor.current = null;
  }

  function release() {
    start.current = null;
    opened.current = false;
    clearHold();
    if (reducedMotion()) {
      setOffset(0);
      setPhase("idle");
      return;
    }
    setPhase("release");
    setOffset(0);
    later(motion.swipeRelease, () => setPhase("idle"));
  }

  function commit(which: Side, action: A) {
    start.current = null;
    opened.current = false;
    clearHold();
    if (action.returns) {
      // A linha volta ao lugar e a tela troca o glifo (o Feito na agenda): nao sai nem fecha.
      release();
      onCommit(action);
      return;
    }
    setSide(which);
    setFlying(action);
    pending.current = action;
    if (reducedMotion()) {
      deliver();
      return;
    }
    // O simbolo pula e sai com a linha; depois a linha fecha a altura; so entao a linha muda de lugar.
    setPhase("fly");
    later(motion.swipeFly, () => {
      setPhase("collapse");
      later(motion.swipeCollapse, deliver);
    });
  }

  function openHold() {
    holdTimer.current = null;
    if (start.current?.axis !== "x") return;
    opened.current = true;
    setSide("right");
    setOffset(SWIPE_OPEN_PX);
    setPhase("open");
  }

  // Aberta, tocar fora da linha fecha sem mudar nada. Tocar na linha ela mesma fecha no `onPointerDown`.
  // biome-ignore lint/correctness/useExhaustiveDependencies: so a fase decide se o ouvinte existe; `release` so le refs e setters
  useEffect(() => {
    if (phase !== "open") return;
    const outside = (event: PointerEvent) => {
      if (root.current && event.target instanceof Node && root.current.contains(event.target)) return;
      release();
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
    // `release` so le refs e setters estaveis.

  }, [phase]);

  function onPointerDown(touch: PointerArg) {
    if (phase === "open") {
      // O toque na linha aberta so a fecha: o clique que ele solta nao pode abrir o detalhe.
      swallowClick.current = true;
      release();
      return;
    }
    if (!enabled || phase === "fly" || phase === "collapse") return;
    if (touch.pointerType === "mouse" && touch.button !== 0) return;
    // Um gesto em andamento e do ponteiro que o iniciou: um segundo dedo na linha nao o substitui.
    if (stopListening.current && activePointer.current !== touch.pointerId) return;
    swallowClick.current = false;
    setFlying(null);
    activePointer.current = touch.pointerId;
    start.current = { x: touch.clientX, y: touch.clientY, axis: null };
    listenForTheEnd();
  }

  /** Enquanto o dedo esta embaixo, soltar ou cancelar em qualquer lugar da pagina encerra o gesto desta linha. */
  function listenForTheEnd() {
    stopListening.current?.();
    const up = (touch: PointerEvent) => {
      if (touch.pointerId !== activePointer.current) return;
      stop();
      latest.current.up(touch);
    };
    const cancel = (touch: PointerEvent) => {
      if (touch.pointerId !== activePointer.current) return;
      stop();
      latest.current.cancel();
    };
    const stop = () => {
      document.removeEventListener("pointerup", up);
      document.removeEventListener("pointercancel", cancel);
      stopListening.current = null;
    };
    document.addEventListener("pointerup", up);
    document.addEventListener("pointercancel", cancel);
    stopListening.current = stop;
  }

  function onPointerMove(touch: PointerArg) {
    const origin = start.current;
    if (!origin || touch.pointerId !== activePointer.current) return;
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
    if (opened.current) {
      // Ja aberta e o dedo ainda na tela: deslizar de volta, para aquem do limite, fecha.
      if (dx < SWIPE_THRESHOLD_PX) release();
      return;
    }
    const which: Side = dx >= 0 ? "right" : "left";
    if (dx !== 0) setSide(which);
    setOffset(dx !== 0 && actionOf(which) ? swipeOffset(dx) : 0);
    if (canHold && which === "right" && dx >= SWIPE_THRESHOLD_PX) {
      // "Parar" alem do limite: a espera recomeca se o dedo andar de verdade.
      if (holdAnchor.current === null || Math.abs(dx - holdAnchor.current) > HOLD_JITTER_PX) {
        if (holdTimer.current) clearTimeout(holdTimer.current);
        holdAnchor.current = dx;
        holdTimer.current = setTimeout(openHold, SWIPE_HOLD_MS);
      }
    } else clearHold();
  }

  function onPointerUp(touch: { clientX: number; pointerId: number }) {
    if (touch.pointerId !== activePointer.current) return;
    const origin = start.current;
    if (origin?.axis !== "x") {
      start.current = null;
      clearHold();
      return;
    }
    swallowClick.current = true;
    if (opened.current) {
      // Soltou com a linha aberta: ela fica, esperando a escolha.
      start.current = null;
      return;
    }
    clearHold();
    const dx = touch.clientX - origin.x;
    const which: Side = dx >= 0 ? "right" : "left";
    const action = actionOf(which);
    if (action && Math.abs(dx) >= SWIPE_THRESHOLD_PX) commit(which, action);
    else release();
  }

  function onPointerCancel(touch?: { pointerId: number }) {
    if (touch && touch.pointerId !== activePointer.current) return;
    clearHold();
    if (opened.current) {
      start.current = null;
      return;
    }
    if (start.current?.axis === "x") release();
    else start.current = null;
  }

  latest.current = { up: onPointerUp, cancel: onPointerCancel };

  const rightAction = actionOf("right");
  const leftAction = actionOf("left");
  const hint = [
    rightAction ? `Alt+Shift+seta para a direita: ${rightAction.label}.` : null,
    leftAction ? `Alt+Shift+seta para a esquerda: ${leftAction.label}.` : null,
    canHold ? `Alt+Shift+seta para baixo: escolher entre ${hold?.map((choice) => choice.label).join(" e ")}.` : null,
  ].filter(Boolean).join(" ");
  const shortcuts = [rightAction ? "Alt+Shift+ArrowRight" : null, leftAction ? "Alt+Shift+ArrowLeft" : null, canHold ? "Alt+Shift+ArrowDown" : null].filter(Boolean).join(" ");

  // A linha em si nao recebe o foco: o primeiro item focavel dela (o link do detalhe) carrega as teclas e a descricao.
  useEffect(() => {
    const target = root.current?.querySelector<HTMLElement>("a[href]") ?? root.current?.querySelector<HTMLElement>("button:not([data-slot])");
    if (!target || !hint) return;
    const describedBy = target.getAttribute("aria-describedby");
    target.setAttribute("aria-describedby", describedBy ? `${describedBy} ${hintId}` : hintId);
    target.setAttribute("aria-keyshortcuts", shortcuts);
    return () => {
      target.removeAttribute("aria-keyshortcuts");
      if (describedBy) target.setAttribute("aria-describedby", describedBy);
      else target.removeAttribute("aria-describedby");
    };
  }, [hint, hintId, shortcuts]);

  // Aberta pelo teclado, a primeira escolha recebe o foco.
  useEffect(() => {
    if (phase !== "open" || !focusChoice.current) return;
    focusChoice.current = false;
    root.current?.querySelector<HTMLElement>("button[data-slot='0']")?.focus();
  }, [phase]);

  function onKeyDown(key: KeyboardEvent<HTMLDivElement>) {
    if (phase === "open" && key.key === "Escape") {
      key.preventDefault();
      release();
      root.current?.querySelector<HTMLElement>("a[href]")?.focus();
      return;
    }
    if (!key.altKey || !key.shiftKey || phase !== "idle") return;
    if (key.key === "ArrowDown" && canHold) {
      key.preventDefault();
      start.current = null;
      opened.current = true;
      focusChoice.current = true;
      setSide("right");
      setOffset(SWIPE_OPEN_PX);
      setPhase("open");
      return;
    }
    const which: Side | null = key.key === "ArrowRight" ? "right" : key.key === "ArrowLeft" ? "left" : null;
    const action = which ? actionOf(which) : null;
    if (!which || !action) return;
    key.preventDefault();
    commit(which, action);
  }

  const shown = flying ?? actionOf(side);
  const Mark = shown ? SYMBOLS[shown.kind] : null;
  const progress = Math.min(1, Math.abs(offset) / SWIPE_THRESHOLD_PX);
  const vars = { "--swipe-offset": `${offset}px`, "--swipe-progress": progress } as CSSProperties;
  const { "data-fresh": fresh, ...attributes } = rest;
  return (
    <li
      ref={root}
      className={styles.swipe}
      data-phase={phase}
      data-side={side}
      data-variant={variant}
      data-enabled={enabled ? "true" : undefined}
      data-fresh={fresh === true ? "true" : fresh || undefined}
      style={{ ...style, ...vars }}
      {...attributes}
    >
      <div className={styles.swipeBody} onKeyDown={onKeyDown}>
        {/* Antes do resto: o ultimo filho do corpo continua sendo a linha que desliza. */}
        {hint ? <span id={hintId} className={styles.swipeHint}>{hint}</span> : null}
        {phase === "open" && hold ? (
            hold.map((choice, slot) => {
              const Glyph = SYMBOLS[choice.kind];
              return (
                <button key={choice.kind} type="button" className={styles.swipeChoice} data-kind={choice.kind} data-slot={slot} onClick={() => commit("right", choice)}>
                  <Glyph aria-hidden />
                  {choice.label}
                </button>
              );
            })
        ) : shown && Mark && phase !== "idle" ? (
          <span className={styles.swipeAction} data-kind={shown.kind} data-labelled={labelled ? "true" : undefined} data-armed={progress >= 1 ? "true" : "false"} role="img" aria-label={shown.label}>
            {labelled && side === "left" ? <span aria-hidden>{shown.label}</span> : null}
            <Mark aria-hidden />
            {labelled && side === "right" ? <span aria-hidden>{shown.label}</span> : null}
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
        {after ? (
          <div className={styles.swipeAfter} onKeyDown={(key) => key.stopPropagation()}>
            {after}
          </div>
        ) : null}
      </div>
    </li>
  );
}
