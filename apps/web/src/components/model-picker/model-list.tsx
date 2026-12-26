import { BrandMark, companyMark, providerMark } from "@/components/marks/brand-mark";
import { COMPUTER_BLOCK, FAVORITES_BLOCK, isChosen, isPinned, type ModelBlock, type ModelEntry } from "@/lib/model-picker/rules";
import type { ComputerPickerGroup, ComputerPickerRow } from "@/lib/machines/models";
import { PICKER_TEXTS as TEXTS } from "@/lib/model-picker/texts";
import { freeRowNote } from "@/lib/providers/free-usage";
import type { CompanyModelDto, ModelConnectionDto, ModelOptionsDto, ModelSelection } from "@repo/contracts";
import { Check, Link2, Star } from "lucide-react";
import { type KeyboardEvent, type ReactNode, type RefObject, useEffect, useId, useRef, useState } from "react";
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
  /** A aba à mostra; sem ela, a do computador. */
  block: ModelBlock | undefined;
  /** Com texto na busca, o que a aba tem com esse nome toma o lugar dela; os do computador vêm em `starredComputer`. */
  results: readonly ModelEntry[] | null;
  /** Os modelos que os computadores da pessoa têm ou podem instalar, com a aba "Computador" à mostra. */
  computer?: ComputerPickerGroup | null | undefined;
  /** Os modelos do computador que vêm depois dos demais: os guardados nos favoritos, na aba deles, e os achados pela busca. */
  starredComputer?: readonly ComputerPickerRow[] | undefined;
  computerChosen?: { machineId: string; modelId: string } | null | undefined;
  onPickComputer?: ((row: ComputerPickerRow) => void) | undefined;
  /** A linha "Igual à conversa" (ou "Modelo do app"); ausente na conversa. */
  follow?: { label: string; chosen: boolean; onPick: () => void } | undefined;
}

/**
 * Os modelos da aba à mostra (ou os resultados da busca, de baixo para cima). Só uma linha está na ordem do Tab; ↑, ↓, Home e
 * End andam entre os modelos.
 */
export function ModelList({ listRef, block, results, follow, computer, starredComputer = [], computerChosen, onPickComputer, ...actions }: ModelListProps) {
  const [active, setActive] = useState<string | null>(null);
  const shown = results ?? block?.rows ?? [];
  const keyOf = (entry: ModelEntry) => `${results ? "results" : block?.id}|${entry.model.id}`;
  const computerKeyOf = (entry: ComputerPickerRow) => `${block?.id ?? COMPUTER_BLOCK}|${entry.key}`;
  const isComputerChosen = (entry: ComputerPickerRow) => computerChosen?.machineId === entry.machineId && computerChosen.modelId === entry.modelId;
  const computerRows = computer?.rows ?? starredComputer;
  const keys = [...shown.map(keyOf), ...computerRows.map(computerKeyOf)];
  const chosen = shown.find((entry) => isChosen(entry.model, actions.asked));
  const chosenComputer = computerRows.find(isComputerChosen);
  const chosenKey = chosen ? keyOf(chosen) : chosenComputer && computerKeyOf(chosenComputer);
  const tabbable = active && keys.includes(active) ? active : (chosenKey ?? keys[0]);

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

  const computerRow = (entry: ComputerPickerRow, explanation?: string, first = false) => {
    const key = computerKeyOf(entry);
    return (
      <ComputerRow
        key={key}
        rowKey={key}
        entry={entry}
        explanation={explanation}
        first={first}
        selected={isComputerChosen(entry)}
        favorite={entry.favoriteId !== null && actions.favorites.includes(entry.favoriteId)}
        tabbable={key === tabbable}
        onFocus={() => setActive(key)}
        onPick={onPickComputer}
        onStar={actions.onStar}
      />
    );
  };

  if (results) {
    return (
      // biome-ignore lint/a11y/noStaticElementInteractions: só repassa as setas às linhas.
      <div ref={listRef} className={styles.list} data-results onKeyDown={onKeyDown}>
        {results.length + computerRows.length === 0 ? (
          <p className={styles.empty}>{TEXTS.noResults}</p>
        ) : (
          // biome-ignore lint/a11y/useSemanticElements: cada linha é um grupo de botões, não um item de lista.
          <div role="group" aria-label={TEXTS.results} className={styles.results}>
            {results.map((entry, index) => row(entry, index === 0))}
            {computerRows.map((entry, index) => computerRow(entry, undefined, results.length + index === 0))}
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
      {computer ? <ComputerBlock group={computer} row={computerRow} /> : null}
      {block ? (
        // biome-ignore lint/a11y/useSemanticElements: linhas de botões, não um formulário.
        <div role="group" aria-label={block.name} data-block={block.id}>
          <h3 className={styles.head}>
            <span>{block.name}</span>
            <span className={styles.count}>{block.count}</span>
          </h3>
          {block.id === FAVORITES_BLOCK && block.count === 0 ? <p className={styles.empty}>{TEXTS.noFavorites}</p> : null}
          {block.rows.map((entry) => row(entry))}
          {starredComputer.map((entry) => computerRow(entry))}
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
              <BrandMark mark={providerMark(connection.provider)} size={16} />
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

/**
 * "No seu computador": os modelos que os computadores da pessoa têm ou podem instalar. Na conversa o instalado se guarda nos
 * favoritos e, num computador ligado, se escolhe (a mensagem vai até ele, ADR 0093); o de um desligado fica à vista e diz por
 * que não, o que falta instalar diz "para baixar", e nos demais seletores a aba só se lê. A explicação fica logo abaixo do
 * título para não parecer defeito.
 */
function ComputerBlock({ group, row }: { group: ComputerPickerGroup; row: (entry: ComputerPickerRow, explanation: string) => ReactNode }) {
  const explanation = useId();
  return (
    // biome-ignore lint/a11y/useSemanticElements: linhas de botões, não um formulário.
    <div role="group" aria-label={group.title} data-block={COMPUTER_BLOCK}>
      <h3 className={styles.head}>
        <span>{group.title}</span>
        <span className={styles.count}>{group.rows.length}</span>
      </h3>
      <p id={explanation} className={styles.explanation}>{group.explanation}</p>
      {group.rows.map((entry) => row(entry, explanation))}
    </div>
  );
}

/** Um modelo do computador, na aba dele ou nos favoritos. */
function ComputerRow({ rowKey, entry, explanation, first, selected, favorite, tabbable, onFocus, onPick, onStar }: {
  rowKey: string;
  entry: ComputerPickerRow;
  explanation: string | undefined;
  first: boolean;
  selected: boolean;
  favorite: boolean;
  tabbable: boolean;
  onFocus: () => void;
  onPick: ((row: ComputerPickerRow) => void) | undefined;
  onStar: (favoriteId: string) => void;
}) {
  const { favoriteId } = entry;
  const choosable = entry.selectable && onPick !== undefined;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: só anota qual linha recebeu o foco.
    <div className={styles.row} data-row={rowKey} data-first={first || undefined} onFocus={onFocus}>
      <div className={styles.line}>
        <button
          type="button"
          className={styles.pick}
          data-model-row
          data-computer-model
          data-selectable={choosable || undefined}
          aria-disabled={choosable ? undefined : "true"}
          aria-pressed={choosable ? selected : undefined}
          aria-label={`${entry.name}, ${entry.detail}${entry.reason ? `. ${entry.reason}` : ""}`}
          aria-describedby={explanation}
          tabIndex={tabbable ? 0 : -1}
          onClick={choosable ? () => onPick(entry) : undefined}
        >
          <BrandMark mark={companyMark(entry.companyId)} size={22} />
          <span className={styles.name}>{entry.name}</span>
          <span className={styles.detail}>{entry.detail}</span>
          {selected ? <Check className={styles.check} aria-hidden /> : null}
        </button>
        {favoriteId ? <StarButton name={entry.name} favorite={favorite} tabbable={tabbable} onStar={() => onStar(favoriteId)} /> : null}
      </div>
      {entry.reason && onPick ? <p className={styles.explanation}>{entry.reason}</p> : null}
    </div>
  );
}
