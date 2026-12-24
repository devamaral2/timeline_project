import { BrandMark, companyMark } from "@/components/marks/brand-mark";
import { PICKER_TEXTS as TEXTS } from "@/lib/model-picker/texts";
import { COMPUTER_BLOCK, FAVORITES_BLOCK, type ModelBlock } from "@/lib/model-picker/rules";
import { Monitor, Star } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef } from "react";
import styles from "./company-strip.module.css";

/** A faixa: "Favoritos" e as empresas. Um toque leva a lista até ela; a rolagem da lista move a marcação. */
export function CompanyStrip({ blocks, current, onPick }: { blocks: readonly ModelBlock[]; current: string; onPick: (id: string) => void }) {
  const stripRef = useRef<HTMLDivElement>(null);

  // A empresa marcada fica no meio da faixa.
  useEffect(() => {
    const strip = stripRef.current;
    const item = strip?.querySelector<HTMLElement>(`[data-strip="${CSS.escape(current)}"]`);
    if (strip && item) strip.scrollLeft = item.offsetLeft - (strip.clientWidth - item.offsetWidth) / 2;
  }, [current]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const items = [...(stripRef.current?.querySelectorAll<HTMLElement>("[data-strip]") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: items.length - 1 }[event.key];
    if (next === undefined || at < 0) return;
    event.preventDefault();
    items[(next + items.length) % items.length]?.focus();
  }

  return (
    // biome-ignore lint/a11y/useSemanticElements: um fieldset não rola de lado.
    <div ref={stripRef} role="group" aria-label={TEXTS.companies} className={styles.strip} onKeyDown={onKeyDown}>
      {blocks.map((block) => (
        <button
          key={block.id}
          type="button"
          className={styles.item}
          data-strip={block.id}
          aria-label={`${block.name}, ${TEXTS.modelCount(block.count ?? block.rows.length)}`}
          aria-current={block.id === current ? "true" : undefined}
          tabIndex={block.id === current ? 0 : -1}
          onClick={() => onPick(block.id)}
        >
          <span className={styles.plate}>
            {block.id === FAVORITES_BLOCK ? <Star className={styles.star} aria-hidden /> : block.id === COMPUTER_BLOCK ? <Monitor className={styles.star} aria-hidden /> : <BrandMark mark={companyMark(block.id)} size={22} />}
          </span>
          <span className={styles.name}>{block.name}</span>
        </button>
      ))}
    </div>
  );
}
