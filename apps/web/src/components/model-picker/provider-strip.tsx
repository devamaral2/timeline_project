import { BrandMark, providerMark } from "@/components/marks/brand-mark";
import { PICKER_TEXTS as TEXTS } from "@/lib/model-picker/texts";
import { COMPUTER_BLOCK, FAVORITES_BLOCK, type ModelBlock } from "@/lib/model-picker/rules";
import { ChevronLeft, ChevronRight, Monitor, Plus, Star } from "lucide-react";
import Link from "next/link";
import { type KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import styles from "./provider-strip.module.css";

/** O que a faixa mostra de uma aba. */
export type StripItem = Pick<ModelBlock, "id" | "name" | "count">;

/**
 * As abas do seletor: "Favoritos", "Computador" e os provedores ligados. Um toque troca a lista. Com mais abas do que cabem, a
 * faixa rola de lado: com o dedo, com a roda do mouse e com as setas das pontas. No fim, o "+" leva a Provedores (`addHref`), para
 * ligar outro.
 */
export function ProviderStrip({ items, current, onPick, addHref, onLeave }: {
  items: readonly StripItem[];
  current: string;
  onPick: (id: string) => void;
  /** A página Provedores; ausente para quem não a vê. */
  addHref?: string | undefined;
  /** O toque no "+": a folha sai da frente da página. */
  onLeave: () => void;
}) {
  const stripRef = useRef<HTMLDivElement>(null);
  const [hidden, setHidden] = useState({ before: false, after: false });

  const measure = useCallback(() => {
    const strip = stripRef.current;
    if (!strip) return;
    const before = strip.scrollLeft > 1;
    const after = strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 1;
    setHidden((last) => (last.before === before && last.after === after ? last : { before, after }));
  }, []);

  // A aba marcada fica no meio da faixa.
  // biome-ignore lint/correctness/useExhaustiveDependencies: outra lista de abas muda o que cabe na faixa.
  useEffect(() => {
    const strip = stripRef.current;
    const item = strip?.querySelector<HTMLElement>(`[data-strip="${CSS.escape(current)}"]`);
    if (strip && item) strip.scrollLeft = item.offsetLeft - (strip.clientWidth - item.offsetWidth) / 2;
    measure();
  }, [current, items.length, measure]);

  useEffect(() => {
    const strip = stripRef.current;
    if (!strip) return;
    // A roda do mouse só anda para cima e para baixo: aqui ela vira o movimento de lado. O do React não deixa segurar a página.
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY) || strip.scrollWidth <= strip.clientWidth) return;
      event.preventDefault();
      strip.scrollLeft += event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 24 : event.deltaY;
    };
    strip.addEventListener("wheel", onWheel, { passive: false });
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
    observer?.observe(strip);
    return () => {
      strip.removeEventListener("wheel", onWheel);
      observer?.disconnect();
    };
  }, [measure]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const buttons = [...(stripRef.current?.querySelectorAll<HTMLElement>("[data-strip]") ?? [])];
    const at = buttons.indexOf(document.activeElement as HTMLElement);
    const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: buttons.length - 1 }[event.key];
    if (next === undefined || at < 0) return;
    event.preventDefault();
    buttons[(next + buttons.length) % buttons.length]?.focus();
  }

  function page(direction: 1 | -1) {
    const strip = stripRef.current;
    if (!strip) return;
    const smooth = !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    strip.scrollBy({ left: direction * strip.clientWidth * 0.7, behavior: smooth ? "smooth" : "auto" });
  }

  // As setas são só do mouse: o teclado e o leitor de tela já andam pelas abas.
  const arrow = (direction: 1 | -1) => (
    <button
      type="button"
      className={styles.arrow}
      data-side={direction === 1 ? "after" : "before"}
      tabIndex={-1}
      aria-hidden
      onPointerDown={(event) => event.preventDefault()}
      onClick={() => page(direction)}
    >
      {direction === 1 ? <ChevronRight /> : <ChevronLeft />}
    </button>
  );

  return (
    <div className={styles.frame}>
      {/* biome-ignore lint/a11y/useSemanticElements: um fieldset não rola de lado. */}
      <div ref={stripRef} role="group" aria-label={TEXTS.providers} className={styles.strip} onKeyDown={onKeyDown} onScroll={measure}>
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            className={styles.item}
            data-strip={item.id}
            aria-label={`${item.name}, ${TEXTS.modelCount(item.count)}`}
            aria-current={item.id === current ? "true" : undefined}
            tabIndex={item.id === current ? 0 : -1}
            onClick={() => onPick(item.id)}
          >
            <span className={styles.plate}>
              {item.id === FAVORITES_BLOCK ? <Star className={styles.star} aria-hidden /> : item.id === COMPUTER_BLOCK ? <Monitor className={styles.star} aria-hidden /> : <BrandMark mark={providerMark(item.id)} size={22} />}
            </span>
            <span className={styles.name}>{item.name}</span>
          </button>
        ))}
        {addHref ? (
          <Link href={addHref} className={styles.item} data-add onClick={onLeave}>
            <span className={styles.plate}><Plus className={styles.star} aria-hidden /></span>
            <span className={styles.name}>{TEXTS.addProvider}</span>
          </Link>
        ) : null}
      </div>
      {hidden.before ? arrow(-1) : null}
      {hidden.after ? arrow(1) : null}
    </div>
  );
}
