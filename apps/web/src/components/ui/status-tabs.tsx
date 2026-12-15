"use client";

import { motion } from "@repo/theme";
import { type ComponentProps, type CSSProperties, type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import styles from "./status-tabs.module.css";

/** A cor que a aba de destino toma enquanto uma linha chega a ela: a da acao do gesto. */
export type StatusTabTone = "success" | "warning" | "destructive" | "muted";

/** A cor do status de uma aba: a que o glifo toma quando ela esta aberta. */
export type StatusTabColor = "foreground" | "warning" | "success" | "destructive" | "routine";

export interface StatusTab<K extends string> {
  key: K;
  /** O nome da aba: ninguem o escreve na faixa, so o leitor de tela o diz ("Reservadas, 3"). */
  name: string;
  icon: ReactNode;
  count: number;
  color: StatusTabColor;
}

export const statusTabId = (idPrefix: string, key: string): string => `${idPrefix}-aba-${key}`;
export const statusPanelId = (idPrefix: string, key: string): string => `${idPrefix}-painel-${key}`;

/** Ate quantos pixels da borda da tela um arrasto ainda e do trilho, mesmo comecando em cima de uma linha. */
export const PAGE_EDGE_PX = 24;
/** Quantos pixels o dedo anda antes de o eixo se decidir: na vertical a lista rola, na horizontal o trilho anda. */
export const PAGE_LOCK_PX = 8;
/** A velocidade (px/ms) a partir da qual um arremesso vale o painel vizinho, ainda que o trilho nao tenha passado da metade. */
export const PAGE_FLING_PX_MS = 0.3;
/** A margem da pagina de cada lado: enquanto o trilho anda, a janela sangra por ela e cada painel a recupera (`--bleed`). */
export const PAGE_BLEED_PX = 20;
/** Alem das pontas o trilho anda so esta fracao do dedo. */
const RUBBER_BAND = 0.3;
/** So as amostras dos ultimos milissegundos contam para a velocidade do soltar. */
const VELOCITY_WINDOW_MS = 100;

type PointerArg = Parameters<NonNullable<ComponentProps<"div">["onPointerDown"]>>[0];

const reducedMotion = (): boolean => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value));

/**
 * Para onde o trilho vai ao soltar: o painel mais perto da posicao, ou o vizinho na direcao do arremesso (`velocity` em px/ms,
 * positiva quando o dedo vai para a direita, isto e, para o painel anterior). Nunca passa das pontas.
 */
export function pageTarget(position: number, velocity: number, count: number): number {
  let target = Math.round(position);
  if (velocity < -PAGE_FLING_PX_MS) target = Math.floor(position) + 1;
  else if (velocity > PAGE_FLING_PX_MS) target = Math.ceil(position) - 1;
  return clamp(target, 0, count - 1);
}

/** A posicao do trilho para um dedo que andou `dx` a partir de `from`; alem das pontas ela cede (a mola de 0,3). */
export function pagePosition(from: number, dx: number, width: number, count: number): number {
  let position = from - dx / (width || 1);
  if (position < 0) position *= RUBBER_BAND;
  else if (position > count - 1) position = count - 1 + (position - (count - 1)) * RUBBER_BAND;
  return position;
}

/**
 * A faixa de status de Tarefas e de situacao de Execucoes, com o trilho de paineis embaixo (spec "Glifos": a opcao 1 do canvas
 * de seletor de status). Uma coluna de largura igual por status, cada uma com o glifo e a contagem e nenhum nome (o nome vai no
 * `aria-label`, "Reservadas, 3"); a coluna aberta toma a cor do status e o glifo cresce um pouco, na medida de quanto ela esta
 * aberta (`--a`, de 0 a 1), e um fio de 2 px corre sob a faixa na posicao do trilho (`--pos`), esticando-se no meio do caminho.
 *
 * A lista e um trilho horizontal de paineis, um por status. Um arrasto na horizontal que COMECA na faixa ou a ate 24 px da borda
 * da tela anda o trilho (a faixa e o fio acompanham o dedo; alem das pontas o trilho cede; ao soltar ele assenta no painel mais
 * perto, ou no vizinho se o arremesso passou de 0,3 px/ms). Um arrasto que comeca no meio da lista e da linha (o `SwipeRow`) e
 * nao anda o trilho. Tocar numa coluna vai ate ela; as setas, Home e End trocam de aba. Com movimento reduzido o trilho pula, sem
 * animar. Em repouso so o painel aberto existe; os outros so sao desenhados enquanto o trilho anda.
 */
export function StatusPager<K extends string>({ label, idPrefix, tabs, value, onChange, landing, renderPanel }: {
  label: string;
  idPrefix: string;
  tabs: readonly StatusTab<K>[];
  value: K;
  onChange: (key: K) => void;
  /** A aba para onde uma linha esta indo, e a cor da acao. */
  landing?: { key: K; tone: StatusTabTone } | null;
  /** O conteudo do painel de um status. */
  renderPanel: (key: K) => ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const indexOfValue = Math.max(0, tabs.findIndex((tab) => tab.key === value));
  /** Onde o trilho esta, em paineis: fracionario enquanto o dedo arrasta ou a animacao corre. */
  const position = useRef(indexOfValue);
  const frame = useRef(0);
  /** O painel para onde o trilho assenta agora; a troca de `value` que ele mesmo causou nao o anima de novo. */
  const settlingTo = useRef<number | null>(null);
  const mounted = useRef(false);
  const swallowClick = useRef(false);
  /** `resume`: o painel para onde o trilho assentava quando o dedo o interrompeu; um toque sem arrasto o retoma. */
  const gesture = useRef<{ x: number; y: number; from: number; axis: "x" | null; samples: [number, number][]; resume: number | null } | null>(null);
  const stopListening = useRef<(() => void) | null>(null);
  /** Os valores da renderizacao mais recente, para os ouvintes do documento e o laco da animacao nao ficarem com valores velhos. */
  const latest = useRef({ tabs, value, onChange, up: () => {}, cancel: () => {} });
  latest.current.tabs = tabs;
  latest.current.value = value;
  latest.current.onChange = onChange;
  /** O trilho anda (arrasto ou animacao): os paineis vizinhos existem. */
  const [moving, setMoving] = useState(false);

  /** Escreve a posicao nas variaveis que o CSS le: o fio, a abertura de cada coluna e o trilho. Nada de re-render por quadro. */
  function paint(next: number) {
    position.current = next;
    const element = root.current;
    if (!element) return;
    const last = latest.current.tabs.length - 1;
    const near = clamp(next, 0, last);
    element.style.setProperty("--pos", next.toFixed(4));
    element.style.setProperty("--st", Math.sin(Math.PI * (near - Math.floor(near))).toFixed(3));
    latest.current.tabs.forEach((tab, index) => {
      element.querySelector<HTMLElement>(`[data-tab="${index}"]`)?.style.setProperty("--a", Math.max(0, 1 - Math.abs(next - index)).toFixed(3));
    });
  }

  function land(target: number) {
    paint(target);
    settlingTo.current = null;
    setMoving(false);
  }

  /** Anima o trilho ate o painel `target` (ease-out quart); com movimento reduzido ele pula. */
  function animateTo(target: number) {
    cancelAnimationFrame(frame.current);
    settlingTo.current = target;
    const from = position.current;
    const distance = target - from;
    if (reducedMotion() || Math.abs(distance) < 0.001) {
      land(target);
      return;
    }
    setMoving(true);
    const duration = Math.min(motion.pageSettleMax, motion.pageSettle + Math.abs(distance) * motion.pageSettleStep);
    const began = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - began) / duration);
      paint(from + distance * (1 - (1 - k) ** 4));
      if (k < 1) frame.current = requestAnimationFrame(step);
      else land(target);
    };
    frame.current = requestAnimationFrame(step);
  }

  // A aba aberta mudou por fora do arrasto (toque numa coluna, teclado, a tela): o trilho vai ate ela. Na primeira vez so se pinta.
  useLayoutEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      paint(indexOfValue);
      return;
    }
    if (settlingTo.current === indexOfValue) return;
    animateTo(indexOfValue);
    // biome-ignore lint/correctness/useExhaustiveDependencies: so a aba aberta dispara a animacao; o resto vem de `latest`.
  }, [indexOfValue]);

  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current);
      stopListening.current?.();
    },
    [],
  );

  function stopTracking() {
    stopListening.current?.();
  }

  function onPointerDownCapture(touch: PointerArg) {
    if (touch.pointerType === "mouse" && touch.button !== 0) return;
    swallowClick.current = false;
    const onStrip = (touch.target as Element).closest?.("[data-strip]") != null;
    const onEdge = touch.clientX < PAGE_EDGE_PX || touch.clientX > window.innerWidth - PAGE_EDGE_PX;
    // No meio da lista o arrasto e da linha; so a faixa e a borda da tela sao do trilho.
    if (!onStrip && !onEdge) return;
    // A borda e do trilho ainda que haja uma linha embaixo do dedo: a linha nem chega a ouvir o toque.
    if (!onStrip) {
      touch.stopPropagation();
      // Com o mouse, o arrasto que comeca na borda nao seleciona o texto da linha que ele cruza.
      if (touch.pointerType === "mouse") touch.preventDefault();
    }
    cancelAnimationFrame(frame.current);
    const resume = settlingTo.current;
    settlingTo.current = null;
    gesture.current = { x: touch.clientX, y: touch.clientY, from: position.current, axis: null, samples: [[performance.now(), touch.clientX]], resume };
    stopTracking();
    const up = () => {
      stop();
      latest.current.up();
    };
    const cancel = () => {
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

  /** De quanto em quanto o trilho anda por painel: a largura da janela, que so sangra pelas margens depois que o trilho comeca a andar. */
  function strideOf(): number {
    const element = viewport.current;
    if (!element?.offsetWidth) return window.innerWidth;
    return element.offsetWidth + (element.dataset.moving === "true" ? 0 : 2 * PAGE_BLEED_PX);
  }

  function onPointerMove(touch: PointerArg) {
    const origin = gesture.current;
    if (!origin) return;
    const dx = touch.clientX - origin.x;
    const dy = touch.clientY - origin.y;
    if (origin.axis === null) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < PAGE_LOCK_PX) return;
      if (Math.abs(dy) > Math.abs(dx)) {
        // Na vertical a lista rola e o trilho nao participa mais deste toque.
        gesture.current = null;
        stopTracking();
        if (origin.resume !== null) animateTo(origin.resume);
        return;
      }
      origin.axis = "x";
      setMoving(true);
      try {
        root.current?.setPointerCapture?.(touch.pointerId);
      } catch {
        // O ponteiro ja nao esta ativo: o arrasto segue sem a captura.
      }
    }
    paint(pagePosition(origin.from, dx, strideOf(), latest.current.tabs.length));
    origin.samples.push([performance.now(), touch.clientX]);
    if (origin.samples.length > 6) origin.samples.shift();
  }

  function onPointerUp() {
    const origin = gesture.current;
    gesture.current = null;
    if (origin?.axis !== "x") {
      if (origin && origin.resume !== null) animateTo(origin.resume);
      return;
    }
    swallowClick.current = true;
    const now = performance.now();
    const recent = origin.samples.filter(([time]) => now - time <= VELOCITY_WINDOW_MS);
    const first = recent[0] ?? origin.samples[origin.samples.length - 1];
    const last = origin.samples[origin.samples.length - 1];
    const velocity = first && last ? (last[1] - first[1]) / Math.max(1, last[0] - first[0]) : 0;
    const current = latest.current;
    const target = pageTarget(position.current, velocity, current.tabs.length);
    animateTo(target);
    const next = current.tabs[target];
    if (next && next.key !== current.value) current.onChange(next.key);
  }

  function onPointerCancel() {
    const origin = gesture.current;
    gesture.current = null;
    // Um arrasto interrompido assenta onde o dedo estava, no painel mais perto.
    if (origin?.axis === "x") animateTo(pageTarget(position.current, 0, latest.current.tabs.length));
    else if (origin && origin.resume !== null) animateTo(origin.resume);
  }

  latest.current.up = onPointerUp;
  latest.current.cancel = onPointerCancel;

  function onKeyDown(key: KeyboardEvent<HTMLDivElement>) {
    const step = key.key === "ArrowRight" ? 1 : key.key === "ArrowLeft" ? -1 : 0;
    const index = tabs.findIndex((tab) => tab.key === value);
    const next = key.key === "Home" ? tabs[0] : key.key === "End" ? tabs[tabs.length - 1] : step === 0 ? undefined : tabs[(index + step + tabs.length) % tabs.length];
    if (!next) return;
    key.preventDefault();
    onChange(next.key);
    document.getElementById(statusTabId(idPrefix, next.key))?.focus();
  }

  const panels = moving ? tabs : tabs.filter((tab) => tab.key === value);
  return (
    <div
      ref={root}
      className={styles.pager}
      style={{ "--cols": tabs.length, "--bleed": `${PAGE_BLEED_PX}px`, "--edge": `${PAGE_EDGE_PX}px` } as CSSProperties}
      onPointerDownCapture={onPointerDownCapture}
      onPointerMove={onPointerMove}
      onClickCapture={(click) => {
        if (!swallowClick.current) return;
        swallowClick.current = false;
        click.preventDefault();
        click.stopPropagation();
      }}
    >
      <div className={styles.strip} data-strip role="tablist" aria-label={label} onKeyDown={onKeyDown}>
        {tabs.map((tab, index) => {
          const open = tab.key === value;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              id={statusTabId(idPrefix, tab.key)}
              aria-selected={open}
              aria-controls={statusPanelId(idPrefix, tab.key)}
              aria-label={`${tab.name}, ${tab.count}`}
              tabIndex={open ? 0 : -1}
              className={styles.tab}
              data-tab={index}
              data-color={tab.color}
              data-landing={landing?.key === tab.key ? landing.tone : undefined}
              draggable={false}
              onClick={() => onChange(tab.key)}
            >
              <span className={styles.glyph} aria-hidden>
                {tab.icon}
                <span className={styles.count}>{tab.count}</span>
              </span>
            </button>
          );
        })}
        <span className={styles.line} aria-hidden />
      </div>
      <div ref={viewport} className={styles.viewport} data-moving={moving}>
        <div className={styles.track} data-moving={moving}>
          {panels.map((tab) => {
            const open = tab.key === value;
            return (
              <div
                key={tab.key}
                className={styles.panel}
                role={open ? "tabpanel" : undefined}
                id={open ? statusPanelId(idPrefix, tab.key) : undefined}
                aria-labelledby={open ? statusTabId(idPrefix, tab.key) : undefined}
                aria-hidden={open ? undefined : true}
                inert={open ? undefined : true}
              >
                {renderPanel(tab.key)}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
