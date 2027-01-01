import { BrandMark, companyMark, ProviderMark } from "@/components/marks/brand-mark";
import { FAVORITES_BLOCK, isChosen, isPinned, type ModelBlock, type ModelEntry } from "@/lib/model-picker/rules";
import { PICKER_TEXTS as TEXTS } from "@/lib/model-picker/texts";
import { freeRowNote } from "@/lib/providers/free-usage";
import type { CompanyModelDto, ModelConnectionDto, ModelOptionsDto, ModelSelection } from "@repo/contracts";
import { Check, Link2, Star } from "lucide-react";
import { type KeyboardEvent, type RefObject, useEffect, useRef, useState } from "react";
import styles from "./model-list.module.css";

interface RowActions {
  options: ModelOptionsDto;
  asked: ModelSelection | null;
  favorites: readonly string[];
  onPick: (model: CompanyModelDto) => void;
  onConnection: (connection: ModelConnectionDto) => void;
  onStar: (modelId: string) => void;
}

interface ModelListProps extends RowActions {
  listRef: RefObject<HTMLDivElement | null>;
  /** A aba à mostra. */
  block: ModelBlock | undefined;
  /** Com texto na busca, o que a aba tem com esse nome toma o lugar dela. */
  results: readonly ModelEntry[] | null;
  /** A linha "Igual à conversa" (ou "Modelo do app"); ausente na conversa. */
  follow?: { label: string; chosen: boolean; onPick: () => void } | undefined;
}

/**
 * Os modelos da aba à mostra (ou os resultados da busca, de baixo para cima). Só uma linha está na ordem do Tab; ↑, ↓, Home e
 * End andam entre os modelos.
 */
export function ModelList({ listRef, block, results, follow, ...actions }: ModelListProps) {
  const [active, setActive] = useState<string | null>(null);
  const shown = results ?? block?.rows ?? [];
  const keyOf = (entry: ModelEntry) => `${results ? "results" : block?.id}|${entry.model.id}`;
  const keys = shown.map(keyOf);
  const chosen = shown.find((entry) => isChosen(entry.model, actions.asked));
  const tabbable = active && keys.includes(active) ? active : (chosen ? keyOf(chosen) : keys[0]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const rows = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-model-row]") ?? [])];
    const at = rows.indexOf((event.target as HTMLElement).closest("[data-row]")?.querySelector<HTMLElement>("[data-model-row]") as HTMLElement);
    // Nos resultados o primeiro fica embaixo, junto do campo: a seta para cima vai ao seguinte.
    const step = results ? -1 : 1;
    const next = { ArrowDown: at + step, ArrowUp: at - step, Home: results ? rows.length - 1 : 0, End: results ? 0 : rows.length - 1 }[event.key];
    if (next === undefined || at < 0) return;
    event.preventDefault();
    rows[Math.max(0, Math.min(rows.length - 1, next))]?.focus();
  }

  const row = (entry: ModelEntry, first = false) => {
    const key = keyOf(entry);
    return <Row key={key} rowKey={key} entry={entry} first={first} tabbable={key === tabbable} onFocus={() => setActive(key)} {...actions} />;
  };

  if (results) {
    return (
      // biome-ignore lint/a11y/noStaticElementInteractions: só repassa as setas às linhas.
      <div ref={listRef} className={styles.list} data-results onKeyDown={onKeyDown}>
        {results.length === 0 ? (
          <p className={styles.empty}>{TEXTS.noResults}</p>
        ) : (
          // biome-ignore lint/a11y/useSemanticElements: cada linha é um grupo de botões, não um item de lista.
          <div role="group" aria-label={TEXTS.results} className={styles.results}>
            {results.map((entry, index) => row(entry, index === 0))}
          </div>
        )}
      </div>
    );
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: só repassa as setas às linhas.
    <div ref={listRef} className={styles.list} onKeyDown={onKeyDown}>
      {follow ? (
        <button type="button" className={styles.follow} aria-pressed={follow.chosen} onClick={follow.onPick}>
          <Link2 aria-hidden />
          <span>{follow.label}</span>
          {follow.chosen ? <Check className={styles.check} aria-hidden /> : null}
        </button>
      ) : null}
      {block ? (
        // biome-ignore lint/a11y/useSemanticElements: linhas de botões, não um formulário.
        <div role="group" aria-label={block.name} data-block={block.id}>
          <h3 className={styles.head}>
            <span>{block.name}</span>
            <span className={styles.count}>{block.count}</span>
          </h3>
          {block.id === FAVORITES_BLOCK && block.count === 0 ? <p className={styles.empty}>{TEXTS.noFavorites}</p> : null}
          {block.rows.map((entry) => row(entry))}
        </div>
      ) : null}
    </div>
  );
}

function Row({ rowKey, entry, first, tabbable, onFocus, options, asked, favorites, onPick, onConnection, onStar }: RowActions & {
  rowKey: string;
  entry: ModelEntry;
  first: boolean;
  tabbable: boolean;
  onFocus: () => void;
}) {
  const { company, model } = entry;
  const selected = isChosen(model, asked);
  const favorite = favorites.includes(model.id);
  const note = model.connections.map((item) => freeRowNote(options, item.provider, item.model)).find(Boolean);
  const pillsRef = useRef<HTMLDivElement>(null);
  // A faixa de conexões rola até a escolhida.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a conexão escolhida muda o que o efeito acha no DOM.
  useEffect(() => {
    const pills = pillsRef.current;
    const pill = pills?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (pills && pill && selected) pills.scrollLeft = pill.offsetLeft - (pills.clientWidth - pill.offsetWidth) / 2;
  }, [selected, asked?.provider]);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: só anota qual linha recebeu o foco.
    <div className={styles.row} data-row={rowKey} data-first={first || undefined} onFocus={onFocus}>
      <div className={styles.line}>
        <button type="button" className={styles.pick} data-model-row aria-label={model.name} aria-pressed={selected} tabIndex={tabbable ? 0 : -1} onClick={() => onPick(model)}>
          <BrandMark mark={companyMark(company.id)} size={22} />
          <span className={styles.name}>{model.name}</span>
          {note ? <span className={styles.note} data-model-free>{note}</span> : null}
          {selected ? <Check className={styles.check} aria-hidden /> : null}
        </button>
        {isPinned(model) ? (
          <span className={styles.star} data-pinned role="img" aria-label={TEXTS.pinned(model.name)}><Star aria-hidden /></span>
        ) : (
          <StarButton name={model.name} favorite={favorite} tabbable={tabbable} onStar={() => onStar(model.id)} />
        )}
      </div>
      {selected && model.connections.length > 1 ? (
        // biome-ignore lint/a11y/useSemanticElements: pílulas de um modelo, não um formulário.
        <div ref={pillsRef} role="group" aria-label={TEXTS.connections} className={styles.connections}>
          {model.connections.map((connection) => (
            <button
              key={connection.provider}
              type="button"
              className={styles.connection}
              aria-pressed={asked?.provider === connection.provider && asked.model === connection.model}
              onClick={() => onConnection(connection)}
            >
              <ProviderMark provider={connection.provider} size={16} />
              {connection.name}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function StarButton({ name, favorite, tabbable, onStar }: { name: string; favorite: boolean; tabbable: boolean; onStar: () => void }) {
  return (
    <button
      type="button"
      className={styles.star}
      aria-label={favorite ? TEXTS.unfavorite(name) : TEXTS.favorite(name)}
      aria-pressed={favorite}
      tabIndex={tabbable ? 0 : -1}
      onClick={onStar}
    >
      <Star aria-hidden />
    </button>
  );
}
