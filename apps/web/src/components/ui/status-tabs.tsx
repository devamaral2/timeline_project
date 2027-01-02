"use client";

import { motion } from "@repo/theme";
import { type CSSProperties, type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { PAGE_FLING_PX_MS, PAGE_LOCK_PX, type PagePress as Press, pageDragZone } from "./page-drag";
import styles from "./status-tabs.module.css";

export { PAGE_EDGE_PX, PAGE_FLING_PX_MS, PAGE_LOCK_PX } from "./page-drag";

/** A cor que a aba de destino toma enquanto uma linha chega a ela: a da acao do gesto. */
export type StatusTabTone = "success" | "warning" | "destructive" | "muted" | "accent";

/** A cor do status de uma aba: a que o glifo toma quando ela esta aberta. */
export type StatusTabColor = "foreground" | "warning" | "success" | "destructive" | "routine" | "kind" | "accent";

/**
 * Como as colunas da faixa se medem: `equal` e uma largura igual por coluna (Tarefas, Execucoes); `content` e a largura do que a
 * coluna leva (o glifo e a contagem, com o respiro dos lados), com o mesmo espaco entre elas (Artefatos). Na segunda, com mais
 * colunas do que cabem, a faixa anda de lado para manter a aberta a vista.
 */
export type StatusTabSizing = "equal" | "content";

export interface StatusTab<K extends string> {
  key: K;
  /** O nome da aba: ninguem o escreve na faixa, so o leitor de tela o diz ("Reservadas, 3"). */
  name: string;
  icon: ReactNode;
  count: number;
  /** A conta por extenso ("12 de 25"), a direita do nome e no lugar do numero para o leitor de tela. */
  detail?: string;
  color: StatusTabColor;
  /** O matiz oklch da cor `kind` (a de um tipo de artefato, a mesma da capsula dele); ignorado nas outras cores. */
  hue?: number | null;
}

export const statusTabId = (idPrefix: string, key: string): string => `${idPrefix}-aba-${key}`;
export const statusPanelId = (idPrefix: string, key: string): string => `${idPrefix}-painel-${key}`;

/** A margem da pagina de cada lado: enquanto o trilho anda, a janela sangra por ela e cada painel a recupera (`--bleed`). */
export const PAGE_BLEED_PX = 20;
/** Alem das pontas o trilho anda so esta fracao do dedo. */
const RUBBER_BAND = 0.3;
/** So as amostras dos ultimos milissegundos contam para a velocidade do soltar. */
const VELOCITY_WINDOW_MS = 100;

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
 * O cabecalho de status de Tarefas e de situacao de Execucoes, com o trilho de paineis embaixo (a opcao "D · Proporcao" do canvas
 * de seletor de status, sem o "N de M" e com colunas iguais). Em cima, o nome do status aberto; embaixo, uma barra com um
 * segmento de largura igual por status, e sob cada segmento, no centro, o glifo e a contagem (o nome vai no `aria-label`,
 * "Reservadas, 3"). O segmento aberto engrossa e toma a cor cheia do status, o glifo e a contagem dele a cor do texto, na medida de
 * quanto ele esta aberto (`--a`, de 0 a 1); os nomes trocam com um esmaecer enquanto o trilho anda (`--pos`).
 *
 * A lista e um trilho horizontal de paineis, um por status. Um arrasto na horizontal que COMECA na faixa, a ate 24 px da borda
 * da tela ou fora das linhas (o vazio da lista, o fundo da tela abaixo dela) anda o trilho (o cabecalho acompanha o dedo;
 * alem das pontas o trilho cede; ao soltar ele assenta no painel mais perto, ou no vizinho se o arremesso passou de 0,3 px/ms).
 * Um arrasto que comeca no meio de uma linha e dela (o `SwipeRow`) e nao anda o trilho. Tocar numa coluna vai ate ela; as setas, Home e End trocam de aba. Com movimento reduzido o trilho pula, sem
 * animar. Em repouso so o painel aberto existe; os outros so sao desenhados enquanto o trilho anda.
 */
export function StatusPager<K extends string>({ label, idPrefix, tabs, value, onChange, landing, sizing = "equal", pinned = false, renderPanel }: {
  label: string;
  idPrefix: string;
  tabs: readonly StatusTab<K>[];
  value: K;
  onChange: (key: K) => void;
  /** A aba para onde uma linha esta indo, e a cor da acao. */
  landing?: { key: K; tone: StatusTabTone } | null;
  /** O conteudo do painel de um status. */
  /** `content`: cada coluna tem a largura do que leva, com espaco igual entre elas, e a faixa anda de lado quando passa da tela. */
  sizing?: StatusTabSizing;
  /** Dentro de uma folha: o nome e a faixa ficam presos no alto dela enquanto o painel rola. */
  pinned?: boolean;
  renderPanel: (key: K) => ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  /** A coluna que a faixa mostrou por ultimo ao andar de lado: so troca quando o trilho passa para outra. */
  const revealed = useRef("");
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
  const gesture = useRef<{ pointerId: number; x: number; y: number; from: number; axis: "x" | null; samples: [number, number][]; resume: number | null; outside: boolean } | null>(null);
  const stopListening = useRef<(() => void) | null>(null);
  /** Os valores da renderizacao mais recente, para os ouvintes do documento e o laco da animacao nao ficarem com valores velhos. */
  const latest = useRef({ tabs, value, sizing, onChange, down: (_: Press, __: boolean) => {}, move: (_: Press) => {}, up: () => {}, cancel: () => {} });
  latest.current.tabs = tabs;
  latest.current.sizing = sizing;
  latest.current.value = value;
  latest.current.onChange = onChange;
  /** O trilho anda (arrasto ou animacao): os paineis vizinhos existem. */
  const [moving, setMoving] = useState(false);

  /** Com mais colunas do que cabem, anda a faixa de lado para a coluna `index` ficar no meio da vista (presa nas pontas). */
  function reveal(index: number) {
    const element = strip.current;
    const seen = `${index}/${latest.current.tabs.length}`;
    if (!element || seen === revealed.current) return;
    revealed.current = seen;
    if (element.scrollWidth <= element.clientWidth) return;
    const column = element.querySelector<HTMLElement>(`[data-tab="${index}"]`);
    if (!column) return;
    const left = clamp(column.offsetLeft + column.offsetWidth / 2 - element.clientWidth / 2, 0, element.scrollWidth - element.clientWidth);
    element.scrollTo?.({ left, behavior: reducedMotion() ? "auto" : "smooth" });
  }

  /** Escreve a posicao nas variaveis que o CSS le: a abertura de cada status (nome e segmento) e o trilho. Nada de re-render por quadro. */
  function paint(next: number) {
    position.current = next;
    const element = root.current;
    if (!element) return;
    element.style.setProperty("--pos", next.toFixed(4));
    reveal(Math.round(clamp(next, 0, latest.current.tabs.length - 1)));
    latest.current.tabs.forEach((_, index) => {
      const openness = Math.max(0, 1 - Math.abs(next - index)).toFixed(3);
      for (const part of element.querySelectorAll<HTMLElement>(`[data-tab="${index}"]`)) part.style.setProperty("--a", openness);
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
  // biome-ignore lint/correctness/useExhaustiveDependencies: so a aba aberta dispara a animacao; o resto vem de `latest`.
  useLayoutEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      paint(indexOfValue);
      return;
    }
    if (settlingTo.current === indexOfValue) return;
    animateTo(indexOfValue);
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

  /**
   * O toque e do trilho? A faixa sempre; abaixo dela, a borda da tela (mesmo em cima de uma linha, que nem chega a ouvir o toque)
   * e qualquer ponto que nao seja uma linha nem um controle: o vazio da lista, o texto de lista vazia, o fundo da tela ate a
   * barra. O trilho ocupa so a altura da lista, por isso ele ouve o documento, e nao so a si mesmo.
   */
  function claims(press: Press): "strip" | "edge" | "free" | null {
    const element = root.current;
    const target = press.target instanceof Element ? press.target : null;
    if (!element || !target) return null;
    if (element.contains(target) && target.closest("[data-strip]")) {
      // Na medida `content` a faixa pode passar da tela: o dedo a rola de lado, e tocar numa coluna a abre.
      return latest.current.sizing === "content" ? null : "strip";
    }
    const strip = element.querySelector("[data-strip]");
    if (!strip) return null;
    return pageDragZone(press, element, strip.getBoundingClientRect().top);
  }

  /**
   * O comeco de um arrasto. Dentro do trilho ele chega pelo React (`outside` falso: o React leva o mover); fora dele, no fundo da
   * tela, pelo ouvinte do documento, que entao ouve tambem o mover.
   */
  function onPointerDown(press: Press, outside: boolean) {
    // Um segundo dedo no meio de um arrasto nao o assume nem o termina.
    if (gesture.current) return;
    if (press.pointerType === "mouse" && press.button !== 0) return;
    const zone = claims(press);
    if (!zone) return;
    swallowClick.current = false;
    if (zone !== "strip") {
      // A linha embaixo do dedo na borda nem chega a ouvir o toque; com o mouse, o arrasto nao seleciona texto.
      press.stopPropagation();
      if (press.pointerType === "mouse") press.preventDefault();
    }
    cancelAnimationFrame(frame.current);
    const resume = settlingTo.current;
    settlingTo.current = null;
    gesture.current = { pointerId: press.pointerId, x: press.clientX, y: press.clientY, from: position.current, axis: null, samples: [[performance.now(), press.clientX]], resume, outside };
    stopTracking();
    const mine = (event: PointerEvent) => event.pointerId === press.pointerId;
    const move = (next: PointerEvent) => {
      if (mine(next)) latest.current.move(next);
    };
    const up = (end: PointerEvent) => {
      if (!mine(end)) return;
      stop();
      latest.current.up();
    };
    const cancel = (end: PointerEvent) => {
      if (!mine(end)) return;
      stop();
      latest.current.cancel();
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

  // O trilho ouve tambem o toque que comeca fora dele (na captura do documento), e, enquanto existe, a tela so rola na vertical:
  // o arrasto na horizontal no fundo da tela chega ao trilho em vez de virar um gesto do navegador.
  useEffect(() => {
    const down = (press: PointerEvent) => {
      if (press.target instanceof Node && root.current?.contains(press.target)) return;
      latest.current.down(press, true);
    };
    document.addEventListener("pointerdown", down, true);
    const body = document.body.style;
    const before = body.touchAction;
    body.touchAction = "pan-y pinch-zoom";
    return () => {
      document.removeEventListener("pointerdown", down, true);
      body.touchAction = before;
    };
  }, []);

  /** De quanto em quanto o trilho anda por painel: a largura da janela, que so sangra pelas margens depois que o trilho comeca a andar. */
  function strideOf(): number {
    const element = viewport.current;
    if (!element?.offsetWidth) return window.innerWidth;
    return element.offsetWidth + (element.dataset.moving === "true" ? 0 : 2 * PAGE_BLEED_PX);
  }

  function onPointerMove(touch: Press) {
    const origin = gesture.current;
    if (!origin || touch.pointerId !== origin.pointerId) return;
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
        // O que comecou fora do trilho ja e ouvido no documento inteiro; capturar o daria tambem ao trilho, duas vezes.
        if (!origin.outside) root.current?.setPointerCapture?.(touch.pointerId);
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
    // Um arrasto interrompido assenta onde o dedo estava, no painel mais perto, e a escolha acompanha o painel.
    if (origin?.axis === "x") {
      const current = latest.current;
      const target = pageTarget(position.current, 0, current.tabs.length);
      animateTo(target);
      const next = current.tabs[target];
      if (next && next.key !== current.value) current.onChange(next.key);
    } else if (origin && origin.resume !== null) animateTo(origin.resume);
  }

  latest.current.down = onPointerDown;
  latest.current.move = onPointerMove;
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
      data-pinned={pinned || undefined}
      style={{ "--cols": tabs.length, "--bleed": `${PAGE_BLEED_PX}px` } as CSSProperties}
      onPointerDownCapture={(press) => onPointerDown(press, false)}
      onPointerMove={(touch) => {
        if (!gesture.current?.outside) onPointerMove(touch);
      }}
      onClickCapture={(click) => {
        if (!swallowClick.current) return;
        swallowClick.current = false;
        click.preventDefault();
        click.stopPropagation();
      }}
    >
      <div className={styles.titles} aria-hidden>
        {tabs.map((tab, index) => (
          <span key={tab.key} className={styles.title} data-tab={index} data-open={tab.key === value}>
            {tab.name}
            {tab.detail ? <span className={styles.detail}>{tab.detail}</span> : null}
          </span>
        ))}
      </div>
      <div ref={strip} className={styles.strip} data-strip data-sizing={sizing} role="tablist" aria-label={label} onKeyDown={onKeyDown}>
        <div className={styles.stripRow}>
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
                aria-label={`${tab.name}, ${tab.detail ?? tab.count}`}
                tabIndex={open ? 0 : -1}
                className={styles.tab}
                data-tab={index}
                data-color={tab.color}
                style={tab.color === "kind" && tab.hue != null ? ({ "--k-hue": tab.hue } as CSSProperties) : undefined}
                data-landing={landing?.key === tab.key ? landing.tone : undefined}
                draggable={false}
                onClick={() => onChange(tab.key)}
              >
                <i className={styles.segment} aria-hidden />
                <span className={styles.glyph} aria-hidden>
                  {tab.icon}
                  <span className={styles.count}>{tab.count}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <div ref={viewport} className={styles.viewport} data-moving={moving}>
        <div className={styles.track} data-moving={moving}>
          {panels.map((tab) => {
            const open = tab.key === value;
            return (
              <div
                key={tab.key}
                className={styles.panel}
                {...(open ? { role: "tabpanel", id: statusPanelId(idPrefix, tab.key), "aria-labelledby": statusTabId(idPrefix, tab.key) } : {})}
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
