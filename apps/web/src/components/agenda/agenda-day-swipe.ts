"use client";

import { motion } from "@repo/theme";
import { type ComponentProps, type RefObject, useEffect, useRef } from "react";
import { PAGE_FLING_PX_MS, PAGE_LOCK_PX, type PagePress, pageDragZone } from "@/components/ui/page-drag";
import { motionAllowed } from "@/lib/motion/view-transition";

/** A fracao da largura que o dedo anda para o dia vizinho entrar, sem arremesso. */
export const DAY_SWIPE_SHARE = 0.25;
/** Alem do primeiro e do ultimo dia da semana o dia anda so esta fracao do dedo: o elastico de quem chegou na ponta. */
export const DAY_RUBBER_BAND = 0.3;
/** So as amostras dos ultimos milissegundos contam para a velocidade do soltar. */
const VELOCITY_WINDOW_MS = 100;
/** Ate quanto tempo depois de soltar o arrasto o clique que ele gera ainda e engolido (o do toque pode vir atrasado). */
const CLICK_AFTER_DRAG_MS = 500;

/**
 * Para que lado a Agenda anda ao soltar um arrasto de `dx` px numa area de `width` px com `velocity` px/ms (positivos para a
 * direita): `1` (o dia seguinte, o dedo foi para a esquerda), `-1` (o anterior) ou `0` (fica no dia).
 */
export function daySwipeStep(dx: number, velocity: number, width: number): 1 | -1 | 0 {
  if (velocity < -PAGE_FLING_PX_MS || dx < -width * DAY_SWIPE_SHARE) return 1;
  if (velocity > PAGE_FLING_PX_MS || dx > width * DAY_SWIPE_SHARE) return -1;
  return 0;
}

/** Onde a faixa fica com o dedo em `dx`, partindo de `base`, com o elastico fora de `[0, max]`. */
export function dayStripOffset(base: number, dx: number, max: number): number {
  const target = base - dx;
  if (target < 0) return target * DAY_RUBBER_BAND;
  if (target > max) return max + (target - max) * DAY_RUBBER_BAND;
  return target;
}

type Handlers = Pick<ComponentProps<"section">, "onPointerDownCapture" | "onPointerMove">;

/**
 * O deslizar que troca de dia na Agenda por dia, com as regras do trilho de status (`pageDragZone`): o arrasto na horizontal que
 * comeca na borda da tela ou fora das linhas, da faixa de dias para baixo, leva a faixa com o dedo e mostra o dia vizinho. Ao
 * soltar alem de um quarto da largura (ou num arremesso) `onStep` troca de dia: dentro da semana a faixa desliza ate ele
 * (`glided` fica ligado ate a tela trocar, para ela nao reposicionar nem animar de novo); na ponta da semana, onde o dia anda
 * so no elastico, a semana seguinte entra pela tela. Sem andar o bastante a faixa volta. O meio de uma linha continua dela
 * (Feito, Cancelar, Reservar). Dentro da faixa o toque chega pelo React; fora dela, no fundo da tela, pelo documento.
 * `busy` fica ligado do arrasto ao fim do deslize: a rolagem da faixa nao escolhe o dia nesse meio tempo.
 */
export function useDaySwipe({ days, enabled, onStep }: { days: RefObject<HTMLElement | null>; enabled: boolean; onStep: (direction: 1 | -1) => void }): {
  handlers: Handlers;
  busy: RefObject<boolean>;
  glided: RefObject<boolean>;
  /** Uma escolha de dia de fora do deslizar (a semana, o mes): o deslize em curso para, para nao terminar no dia de antes. */
  stop: () => void;
} {
  /**
   * O arrasto em curso: o dedo que o comecou (`pointerId`, um segundo dedo nao o assume), de onde partiu, e `resume`, o dia
   * (em px) a que um deslize interrompido por este toque ia: e o dia ja escolhido, a base do proximo passo, e se o toque nao
   * virar arrasto o deslize continua ate ele.
   */
  const gesture = useRef<{ pointerId: number; x: number; y: number; dx: number; axis: "x" | null; samples: [number, number][]; outside: boolean; base: number; resume: number | null } | null>(null);
  const busy = useRef(false);
  const glided = useRef(false);
  const settling = useRef<number | null>(null);
  /** Para onde (px) o deslize em curso leva a faixa. */
  const settlingTo = useRef<number | null>(null);
  const stopListening = useRef<(() => void) | null>(null);
  const latest = useRef({ enabled, onStep, down: (_: PagePress, __: boolean) => {}, move: (_: PagePress) => {} });
  latest.current.enabled = enabled;
  latest.current.onStep = onStep;

  function release(strip: HTMLElement | null) {
    if (strip) strip.style.scrollSnapType = "";
    busy.current = false;
  }

  function onPointerDown(press: PagePress, outside: boolean) {
    const strip = days.current;
    if (!latest.current.enabled || !strip) return;
    // Um segundo dedo no meio de um arrasto nao o assume nem o termina.
    if (gesture.current) return;
    if (press.pointerType === "mouse" && press.button !== 0) return;
    if (!pageDragZone(press, strip, strip.getBoundingClientRect().top)) return;
    // A linha embaixo do dedo na borda nem chega a ouvir o toque; com o mouse, o arrasto nao seleciona texto.
    press.stopPropagation();
    if (press.pointerType === "mouse") press.preventDefault();
    stopListening.current?.();
    let resume: number | null = null;
    if (settling.current !== null) {
      cancelAnimationFrame(settling.current);
      settling.current = null;
      resume = settlingTo.current;
    }
    settlingTo.current = null;
    gesture.current = { pointerId: press.pointerId, x: press.clientX, y: press.clientY, dx: 0, axis: null, samples: [[performance.now(), press.clientX]], outside, base: strip.scrollLeft, resume };
    const mine = (event: PointerEvent) => event.pointerId === press.pointerId;
    const move = (next: PointerEvent) => {
      if (mine(next)) latest.current.move(next);
    };
    const up = (end: PointerEvent) => {
      if (!mine(end)) return;
      stop();
      finish(false);
    };
    const cancel = (end: PointerEvent) => {
      if (!mine(end)) return;
      stop();
      finish(true);
    };
    const stop = () => {
      if (outside) document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("pointercancel", cancel);
      stopListening.current = null;
    };
    if (outside) document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
    document.addEventListener("pointercancel", cancel);
    stopListening.current = stop;
  }

  function onPointerMove(touch: PagePress) {
    const origin = gesture.current;
    const strip = days.current;
    if (!origin || !strip || touch.pointerId !== origin.pointerId) return;
    const dx = touch.clientX - origin.x;
    const dy = touch.clientY - origin.y;
    if (origin.axis === null) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < PAGE_LOCK_PX) return;
      if (Math.abs(dy) > Math.abs(dx)) {
        // Na vertical a tela rola e o dia nao participa mais deste toque; um deslize que ele interrompeu continua.
        gesture.current = null;
        stopListening.current?.();
        if (origin.resume !== null) glide(strip, origin.resume, () => release(strip));
        return;
      }
      origin.axis = "x";
      busy.current = true;
      // O encaixe da faixa puxaria o dia de volta a cada passo do dedo.
      strip.style.scrollSnapType = "none";
      try {
        if (!origin.outside) strip.setPointerCapture?.(touch.pointerId);
      } catch {
        // O ponteiro ja nao esta ativo: o arrasto segue sem a captura.
      }
    }
    origin.dx = dx;
    strip.scrollLeft = dayStripOffset(origin.base, dx, Math.max(0, strip.scrollWidth - strip.clientWidth));
    origin.samples.push([performance.now(), touch.clientX]);
    if (origin.samples.length > 6) origin.samples.shift();
  }

  /** A faixa anda de onde esta ate `to` no tempo de assentar da pagina; `done` roda no fim. */
  function glide(strip: HTMLElement, to: number, done: () => void) {
    const from = strip.scrollLeft;
    settlingTo.current = to;
    const duration = Math.min(motion.pageSettleMax, motion.pageSettle + Math.abs(to - from) * motion.pageSettleStep);
    if (!motionAllowed() || duration <= 0 || from === to) {
      strip.scrollLeft = to;
      settlingTo.current = null;
      done();
      return;
    }
    const start = performance.now();
    const frame = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      strip.scrollLeft = from + (to - from) * (1 - (1 - t) ** 3);
      if (t < 1) settling.current = requestAnimationFrame(frame);
      else {
        settling.current = null;
        settlingTo.current = null;
        done();
      }
    };
    settling.current = requestAnimationFrame(frame);
  }

  /**
   * O clique que segue o arrasto (o soltar em cima de uma linha) nao abre nada. No toque o clique sintetico pode chegar bem depois
   * do soltar, entao a espera vai ate o proximo toque ou `CLICK_AFTER_DRAG_MS`, o que vier antes.
   */
  function swallowNextClick() {
    const swallow = (click: MouseEvent) => {
      click.preventDefault();
      click.stopPropagation();
      clear();
    };
    const clear = () => {
      window.clearTimeout(timer);
      document.removeEventListener("click", swallow, { capture: true });
      document.removeEventListener("pointerdown", clear, { capture: true });
    };
    const timer = window.setTimeout(clear, CLICK_AFTER_DRAG_MS);
    document.addEventListener("click", swallow, { capture: true });
    document.addEventListener("pointerdown", clear, { capture: true });
  }

  function finish(cancelled: boolean) {
    const origin = gesture.current;
    gesture.current = null;
    const strip = days.current;
    if (!strip) return;
    if (origin?.axis !== "x") {
      // Um toque que interrompeu um deslize e nao virou arrasto: o deslize continua ate o dia escolhido.
      if (origin && origin.resume !== null) glide(strip, origin.resume, () => release(strip));
      return;
    }
    swallowNextClick();

    const now = performance.now();
    const recent = origin.samples.filter(([time]) => now - time <= VELOCITY_WINDOW_MS);
    const first = recent[0] ?? origin.samples[origin.samples.length - 1];
    const last = origin.samples[origin.samples.length - 1];
    const velocity = first && last ? (last[1] - first[1]) / Math.max(1, last[0] - first[0]) : 0;
    const width = strip.clientWidth || window.innerWidth;
    const step = cancelled ? 0 : daySwipeStep(origin.dx, velocity, width);
    // O passo parte do dia ja escolhido (o destino do deslize interrompido), nao de onde a faixa estava no meio dele.
    const index = Math.round((origin.resume ?? origin.base) / width);
    const count = strip.children.length;
    const next = index + step;

    if (step !== 0 && next >= 0 && next < count) {
      // Dentro da semana: a faixa desliza ate o dia, e a tela so troca a selecao.
      glided.current = true;
      latest.current.onStep(step);
      glide(strip, next * width, () => release(strip));
      return;
    }
    if (step !== 0) {
      // Na ponta da semana: a faixa volta do elastico e a semana vizinha entra pela tela.
      strip.scrollLeft = origin.base;
      release(strip);
      latest.current.onStep(step);
      return;
    }
    glide(strip, origin.base, () => release(strip));
  }

  latest.current.down = onPointerDown;
  latest.current.move = onPointerMove;

  // Fora da faixa de dias (o fundo da tela abaixo do dia mais curto) o toque e ouvido no documento, e a tela so rola na vertical:
  // o arrasto na horizontal chega a Agenda em vez de virar um gesto do navegador.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `release` so mexe em refs e no estilo da faixa; o efeito depende de ligar e da faixa.
  useEffect(() => {
    if (!enabled) return;
    const down = (press: PointerEvent) => {
      if (press.target instanceof Node && days.current?.contains(press.target)) return;
      latest.current.down(press, true);
    };
    document.addEventListener("pointerdown", down, true);
    const body = document.body.style;
    const before = body.touchAction;
    body.touchAction = "pan-y pinch-zoom";
    return () => {
      document.removeEventListener("pointerdown", down, true);
      body.touchAction = before;
      stopListening.current?.();
      if (settling.current !== null) cancelAnimationFrame(settling.current);
      settling.current = null;
      settlingTo.current = null;
      gesture.current = null;
      release(days.current);
    };
  }, [enabled, days]);

  return {
    handlers: {
      onPointerDownCapture: (press) => onPointerDown(press, false),
      onPointerMove: (touch) => {
        if (!gesture.current?.outside) onPointerMove(touch);
      },
    },
    busy,
    glided,
    stop: () => {
      // Tambem o arrasto que o dedo ainda segura: soltar depois nao anda a partir da origem velha.
      stopListening.current?.();
      gesture.current = null;
      if (settling.current !== null) cancelAnimationFrame(settling.current);
      settling.current = null;
      settlingTo.current = null;
      release(days.current);
    },
  };
}
