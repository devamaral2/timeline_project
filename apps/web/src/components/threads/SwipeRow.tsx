"use client";

import { motion } from "@repo/theme";
import { Archive, Bookmark, BookmarkMinus, BookmarkPlus, Check, X } from "lucide-react";
import { type ComponentProps, type ComponentType, type CSSProperties, type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { OpenMark } from "@/components/tasks/open-mark";
import styles from "./SwipeRow.module.css";

/** Quantos pixels o dedo anda antes de a linha decidir o eixo: na vertical a lista rola, na horizontal a linha desliza. */
export const SWIPE_LOCK_PX = 8;
/** A primeira parada do trilho: soltar nela vale a acao do lado. */
export const SWIPE_STOP_PX = 84;
/** A segunda parada, so onde ha uma segunda acao a direita (o Cancelar das tarefas). */
export const SWIPE_SECOND_STOP_PX = 176;
/** O ima: a menos disto de uma parada, a linha encaixa nela. */
export const SWIPE_MAGNET_PX = 16;
/** Alem da ultima parada, a linha ainda anda isto de ponta a ponta; depois, so uma fracao do que o dedo andar. */
const SLACK_PX = 14;
const OVERSHOOT = 0.28;
/** Do lado sem acao a linha so cede um pouco, para dizer que ali nao ha nada. */
const DEAD_SIDE_RATIO = 0.22;
const DEAD_SIDE_MAX_PX = 28;

/**
 * Os desenhos que a acao pode ter na parada: finalizar, reservar e revisar sao das threads; feito, reservar (a tarefa),
 * cancelar e reabrir sao das tarefas (lista e agenda); salvar e tirar de Salvos sao dos artefatos.
 */
export type SwipeSymbolKind = "finish" | "reserve" | "review" | "done" | "reserveTask" | "cancel" | "reopen" | "save" | "unsave";

const SYMBOLS: Record<SwipeSymbolKind, ComponentType<{ "aria-hidden"?: boolean }>> = {
  finish: Archive,
  reserve: Bookmark,
  review: OpenMark,
  done: Check,
  reserveTask: Bookmark,
  cancel: X,
  reopen: OpenMark,
  save: BookmarkPlus,
  unsave: BookmarkMinus,
};

/** O que o `SwipeRow` precisa saber de uma acao; quem usa acrescenta o que a tela precisa para gravar. */
export interface SwipeActionBase {
  kind: SwipeSymbolKind;
  label: string;
  /** A linha fica onde esta depois da acao, em vez de fechar a altura e sair (o Feito na agenda). */
  returns?: boolean;
}

/** Em que parada a linha esta: nenhuma, a primeira ou a segunda. */
export type SwipeStage = 0 | 1 | 2;

/** O argumento do ponteiro que o React entrega aos handlers de uma div. */
type PointerArg = Parameters<NonNullable<ComponentProps<"div">["onPointerDown"]>>[0];
type Phase = "idle" | "drag" | "release" | "confirm" | "close" | "rest" | "collapse";
type Side = "left" | "right";

const reducedMotion = (): boolean => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * O trilho: quanto a linha anda para um dedo que andou `delta`, e em que parada ela esta. `stops` e quantas paradas o lado
 * tem. A linha acompanha o dedo de ponta a ponta, encaixa na parada quando chega perto (o ima), e depois da ultima anda so uma
 * fracao. Do lado sem parada ela cede um pouco e mais nada.
 */
export function swipeTrack(delta: number, stops: SwipeStage): { offset: number; stage: SwipeStage } {
  const sign = delta < 0 ? -1 : 1;
  const distance = Math.abs(delta);
  if (stops === 0) return { offset: sign * Math.min(DEAD_SIDE_MAX_PX, distance * DEAD_SIDE_RATIO), stage: 0 };
  const marks = stops === 2 ? [SWIPE_STOP_PX, SWIPE_SECOND_STOP_PX] : [SWIPE_STOP_PX];
  let shown = distance;
  for (const mark of marks) if (Math.abs(shown - mark) < SWIPE_MAGNET_PX) shown = mark;
  const soft = (stops === 2 ? SWIPE_SECOND_STOP_PX : SWIPE_STOP_PX) + SLACK_PX;
  if (shown > soft) shown = soft + (shown - soft) * OVERSHOOT;
  const stage: SwipeStage = stops === 2 && shown >= SWIPE_SECOND_STOP_PX ? 2 : shown >= SWIPE_STOP_PX ? 1 : 0;
  return { offset: sign * shown, stage };
}

const STOP_OFFSET: Record<1 | 2, number> = { 1: SWIPE_STOP_PX, 2: SWIPE_SECOND_STOP_PX };

/**
 * Uma linha de lista que desliza num trilho com paradas (spec "Deslizar com paradas"; Tarefas, Agenda e Execucoes usam a
 * mesma). O gesto e por ponteiro (toque e mouse): depois de poucos pixels o eixo se decide; na vertical a lista rola, na
 * horizontal a linha acompanha o dedo e, atras dela, do lado de onde ela sai, cada parada mostra o glifo e o nome da acao.
 * `toRight` e a acao da primeira parada a direita, `toRightSecond` a da segunda (o Cancelar), `toLeft` a da esquerda; sem
 * acao de um lado a linha so cede um pouco para la. Sem nenhuma (a rotina, a sessao somente leitura) a linha e so uma linha.
 *
 * Soltar numa parada vale a acao dela (a segunda vence a primeira); antes da primeira, a linha volta ao lugar. A confirmacao
 * tem quatro tempos: o glifo da parada pula; a linha fecha de volta ao lugar, como gaveta, ja no estado novo; descansa um
 * instante; fecha a altura e sai. A acao com `returns` para no segundo tempo. Quem usa ouve tres momentos: `onCommit` ao
 * soltar (e quando a tela grava), `onChange` quando a linha passa a mostrar o estado novo e `onLeave` quando ela terminou.
 * Com movimento reduzido os tres acontecem ao soltar. O toque abre o detalhe como sempre; depois de um arraste o clique que o
 * ponteiro solta e engolido.
 *
 * O gesto sempre termina: o ponteiro solto fora da linha (o mouse sai dela antes de o eixo se decidir) e o cancelamento tambem
 * chegam por ouvintes no documento enquanto o dedo esta embaixo.
 *
 * Sem ponteiro: o teclado e a leitura de tela tem o mesmo caminho do gesto. Com o foco na linha, Alt+Shift+seta para a direita
 * vale a primeira parada da direita, Alt+Shift+seta para baixo a segunda e Alt+Shift+seta para a esquerda a da esquerda. O
 * primeiro item focavel da linha traz as teclas em `aria-keyshortcuts` e a descricao delas em `aria-describedby`.
 */
export function SwipeRow<A extends SwipeActionBase>({ toRight, toRightSecond = null, toLeft, onCommit, onChange, onLeave, variant = "thread", style, children, after, ...rest }: {
  toRight: A | null;
  /** A acao da segunda parada a direita. So vale com `toRight`. */
  toRightSecond?: A | null;
  toLeft: A | null;
  /** Ao soltar numa parada: a tela grava. */
  onCommit: (action: A) => void;
  /** A linha passou a mostrar o estado novo: a tela antecipa o status e as contagens. */
  onChange?: (action: A) => void;
  /** A animacao terminou: a linha pode sair da lista (ou, com `returns`, ja esta de volta ao lugar). */
  onLeave?: (action: A) => void;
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
  "data-fresh"?: string | boolean;
}) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [offset, setOffset] = useState(0);
  const [side, setSide] = useState<Side>("right");
  const [stage, setStage] = useState<SwipeStage>(0);
  /** A acao confirmada: do soltar ate a linha terminar. */
  const [chosen, setChosen] = useState<A | null>(null);
  /** As paradas do lado confirmado, como eram ao soltar: a tela ja mostra o estado novo, mas atras da linha fica o que foi escolhido. */
  const [frozen, setFrozen] = useState<A[] | null>(null);
  const start = useRef<{ x: number; y: number; axis: "x" | "y" | null } | null>(null);
  /** O ponteiro que iniciou o gesto: outro dedo (ou o mouse) soltando em qualquer lugar nao o conclui nem o mexe. */
  const activePointer = useRef<number | undefined>(undefined);
  const afterRef = useRef<HTMLDivElement>(null);
  const swallowClick = useRef(false);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const root = useRef<HTMLLIElement>(null);
  /** Os tratadores da renderizacao mais recente, para os ouvintes do documento nao ficarem com valores velhos. */
  const latest = useRef({ up: (_up: { clientX: number; pointerId: number }) => {}, cancel: () => {} });
  const stopListening = useRef<(() => void) | null>(null);
  const hintId = useId();
  const later = (ms: number, run: () => void) => {
    timers.current.push(setTimeout(run, ms));
  };
  /** A acao solta cuja animacao ainda nao terminou: se a linha sair da tela antes (outra aba, um filtro), a tela ainda a fecha. */
  const inFlight = useRef<A | null>(null);
  const leaveRef = useRef(onLeave);
  leaveRef.current = onLeave;
  useEffect(
    () => () => {
      timers.current.forEach(clearTimeout);
      stopListening.current?.();
      // A linha saiu da tela no meio da animacao: a tela recebe o fim do gesto, senao a linha fica guardada como "de saida" e a
      // gravacao nunca se assenta. O estado novo antecipado (`onChange`) nao vem: quem vale e a releitura depois da gravacao.
      const pending = inFlight.current;
      inFlight.current = null;
      if (pending) leaveRef.current?.(pending);
    },
    [],
  );
  /** A animacao terminou: a tela recebe o fim do gesto uma vez so. */
  const leave = (action: A) => {
    inFlight.current = null;
    onLeave?.(action);
  };

  const second = toRight ? toRightSecond : null;
  const stopsOf = (which: Side): A[] => (which === "right" ? [toRight, second] : [toLeft]).filter((action): action is A => action !== null);
  const enabled = toRight !== null || toLeft !== null;
  const busy = phase === "confirm" || phase === "close" || phase === "rest" || phase === "collapse";

  function settle() {
    setPhase("idle");
    setStage(0);
    setChosen(null);
    setFrozen(null);
  }

  function release() {
    start.current = null;
    setStage(0);
    setOffset(0);
    if (reducedMotion()) {
      setPhase("idle");
      return;
    }
    setPhase("release");
    later(motion.swipeRelease, () => setPhase((current) => (current === "release" ? "idle" : current)));
  }

  function commit(which: Side, at: 1 | 2, action: A) {
    start.current = null;
    setSide(which);
    setStage(at);
    setChosen(action);
    setFrozen(stopsOf(which));
    onCommit(action);
    if (reducedMotion()) {
      setOffset(0);
      onChange?.(action);
      onLeave?.(action);
      settle();
      return;
    }
    inFlight.current = action;
    // A linha assenta na parada e o glifo dela pula; depois fecha de volta, ja no estado novo.
    setOffset((which === "right" ? 1 : -1) * STOP_OFFSET[at]);
    setPhase("confirm");
    later(motion.swipeConfirm, () => {
      setPhase("close");
      setOffset(0);
      onChange?.(action);
      later(motion.swipeRelease, () => {
        if (action.returns) {
          leave(action);
          settle();
          return;
        }
        setPhase("rest");
        later(motion.swipeRest, () => {
          setPhase("collapse");
          later(motion.swipeCollapse, () => {
            // A tela tira a linha daqui; se ela ficar (a gravacao falhou e a lista a devolveu), volta a ser uma linha comum.
            leave(action);
            settle();
          });
        });
      });
    });
  }

  function onPointerDown(touch: PointerArg) {
    if (!enabled || busy) return;
    if (touch.pointerType === "mouse" && touch.button !== 0) return;
    // Um gesto em andamento e do ponteiro que o iniciou: um segundo dedo na linha nao o substitui.
    if (stopListening.current && activePointer.current !== touch.pointerId) return;
    swallowClick.current = false;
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
      setPhase("drag");
      try {
        touch.currentTarget.setPointerCapture?.(touch.pointerId);
      } catch {
        // O ponteiro ja nao esta ativo (soltou entre um aviso e outro): o gesto segue sem a captura.
      }
    }
    const which: Side = dx >= 0 ? "right" : "left";
    const track = swipeTrack(dx, stopsOf(which).length as SwipeStage);
    setSide(which);
    setOffset(track.offset);
    setStage(track.stage);
  }

  function onPointerUp(touch: { clientX: number; pointerId: number }) {
    if (touch.pointerId !== activePointer.current) return;
    const origin = start.current;
    if (origin?.axis !== "x") {
      start.current = null;
      return;
    }
    swallowClick.current = true;
    const dx = touch.clientX - origin.x;
    const which: Side = dx >= 0 ? "right" : "left";
    const stops = stopsOf(which);
    const at = swipeTrack(dx, stops.length as SwipeStage).stage;
    const action = at === 0 ? undefined : stops[at - 1];
    if (action && at !== 0) commit(which, at, action);
    else release();
  }

  function onPointerCancel(touch?: { pointerId: number }) {
    if (touch && touch.pointerId !== activePointer.current) return;
    if (start.current?.axis === "x") release();
    else start.current = null;
  }

  latest.current = { up: onPointerUp, cancel: onPointerCancel };

  const hint = [
    toRight ? `Alt+Shift+seta para a direita: ${toRight.label}.` : null,
    second ? `Alt+Shift+seta para baixo: ${second.label}.` : null,
    toLeft ? `Alt+Shift+seta para a esquerda: ${toLeft.label}.` : null,
  ]
    .filter(Boolean)
    .join(" ");
  const shortcuts = [toRight ? "Alt+Shift+ArrowRight" : null, second ? "Alt+Shift+ArrowDown" : null, toLeft ? "Alt+Shift+ArrowLeft" : null].filter(Boolean).join(" ");

  // A linha em si nao recebe o foco: o primeiro item focavel dela (o link do detalhe) carrega as teclas e a descricao.
  useEffect(() => {
    const target = root.current?.querySelector<HTMLElement>("a[href]") ?? root.current?.querySelector<HTMLElement>("button");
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

  function onKeyDown(key: KeyboardEvent<HTMLDivElement>) {
    if (!key.altKey || !key.shiftKey || busy || phase === "drag") return;
    // As teclas de quem esta embaixo da linha (a gaveta das subtarefas) sao dele, nao desta linha.
    if (afterRef.current?.contains(key.target as Node)) return;
    const choice: [Side, 1 | 2, A | null] | null =
      key.key === "ArrowRight" ? ["right", 1, toRight] : key.key === "ArrowDown" ? ["right", 2, second] : key.key === "ArrowLeft" ? ["left", 1, toLeft] : null;
    if (!choice?.[2]) return;
    key.preventDefault();
    commit(choice[0], choice[1], choice[2]);
  }

  const distance = Math.abs(offset);
  const vars = {
    "--swipe-offset": `${offset}px`,
    "--swipe-p": Math.min(1, distance / SWIPE_STOP_PX),
    "--swipe-q": Math.max(0, Math.min(1, (distance - SWIPE_STOP_PX) / (SWIPE_SECOND_STOP_PX - SWIPE_STOP_PX))),
  } as CSSProperties;
  // O estado novo aparece na linha a partir do fechar de gaveta; a que fica onde esta nao ganha a marca de saida.
  const leaving = chosen && !chosen.returns && (phase === "close" || phase === "rest" || phase === "collapse") ? chosen.kind : undefined;
  const { "data-fresh": fresh, ...attributes } = rest;
  return (
    <li ref={root} className={styles.swipe} data-phase={phase} data-side={side} data-stage={stage} data-variant={variant} data-enabled={enabled ? "true" : undefined} data-leaving={leaving} data-fresh={fresh === true ? "true" : fresh || undefined} style={{ ...style, ...vars }} {...attributes}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: so escuta os atalhos Alt+Shift+seta que sobem dos controles focaveis da linha. */}
      <div className={styles.swipeBody} onKeyDown={onKeyDown}>
        {hint ? (
          <span id={hintId} className={styles.swipeHint}>
            {hint}
          </span>
        ) : null}
        {phase === "idle" ? null : (
          <div className={styles.stops} data-side={side}>
            {(frozen ?? stopsOf(side)).map((action, index) => {
              const Glyph = SYMBOLS[action.kind];
              const armed = stage === index + 1;
              return (
                <span key={action.kind} className={styles.stop} data-kind={action.kind} data-slot={index + 1} data-armed={armed ? "true" : "false"} data-popped={armed && phase === "confirm" ? "true" : undefined} role="img" aria-label={action.label}>
                  <Glyph aria-hidden />
                  <span aria-hidden>{action.label}</span>
                </span>
              );
            })}
          </div>
        )}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: o arrasto e da linha; o teclado tem os botoes da propria linha. */}
        <div
          className={styles.swipeRow}
          // Com o mouse, o arrasto que comeca num link da linha (o titulo, o projeto) viraria o "arrastar link" do navegador, que
          // cancela o ponteiro no primeiro passo: a linha nunca deslizaria.
          onDragStart={(drag) => drag.preventDefault()}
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
          <div ref={afterRef} className={styles.swipeAfter}>
            {after}
          </div>
        ) : null}
      </div>
    </li>
  );
}
