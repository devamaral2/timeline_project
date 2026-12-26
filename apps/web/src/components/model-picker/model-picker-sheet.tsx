"use client";

import { AgentIcon } from "@/components/marks/agent-icon";
import { BrandMark, companyMark } from "@/components/marks/brand-mark";
import { useKeyboardViewport } from "@/components/shell/use-keyboard-viewport";
import {
  allowedCompanies, chooseConnection, chooseEntry, chooseLevel, chooseSwitch, chooseThinking, effortControl, findChoice,
  COMPUTER_BLOCK, FAVORITES_BLOCK, isRestricted, modelBlocks, openingBlock, type Picked, pickerSubtitle, pickerSwitches, pickerTitle, type PickerMemory,
  type PickerTarget, searchModels,
} from "@/lib/model-picker/rules";
import { modelSettingsHref } from "@/lib/agent-chat/model-settings";
import { PICKER_TEXTS as TEXTS } from "@/lib/model-picker/texts";
import { useReadOnly } from "@/lib/session/read-only-store";
import { useSessionState } from "@/lib/session/use-session";
import { COMPUTER_MODEL_TEXTS } from "@/lib/machines/model-texts";
import { computerFavoriteId, type ComputerPickerGroup, type ComputerPickerRow, favoriteComputerRows, searchComputerRows } from "@/lib/machines/models";
import type { CompanyModelDto, ModelOptionsDto, ModelProvider, ModelSelection } from "@repo/contracts";
import { ChevronDown, Search, X } from "lucide-react";
import {
  type KeyboardEvent, type MouseEvent, type RefObject, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState,
} from "react";
import { createPortal } from "react-dom";
import { AgentMenu, type AgentMenuProps } from "./agent-menu";
import { ProviderStrip, type StripItem } from "./provider-strip";
import { EffortPanel } from "./effort-panel";
import { ModelList } from "./model-list";
import styles from "./model-picker-sheet.module.css";

/**
 * A folha do seletor de modelo (spec #509), a mesma por cima do chat (com o menu dos agentes) e embutida em quem pede um
 * modelo. Ela não guarda a escolha: mostra o alvo que recebe e avisa o que a pessoa tocou. Fechar não muda nada.
 */
export interface PickerSheetProps {
  id?: string | undefined;
  target: PickerTarget & { key: string };
  /** As opções como o servidor as deu; a folha filtra o que o alvo aceita. */
  options: ModelOptionsDto;
  privateProviders: readonly ModelProvider[];
  /** A escolha pedida para o alvo; `null` sem modelo próprio. */
  asked: ModelSelection | null;
  memory: PickerMemory;
  /** O que a conversa usa agora, para quem a segue. */
  conversation: ModelSelection | null;
  favorites: readonly string[];
  /** Os modelos que os computadores da pessoa têm ou podem instalar. Só a conversa os escolhe (`onPickComputer`); nos demais só se leem. */
  computer?: ComputerPickerGroup | null | undefined;
  /** O modelo do computador que a conversa usa agora (ADR 0093). */
  computerChosen?: { machineId: string; modelId: string } | null | undefined;
  /** A pessoa tocou num modelo de um computador ligado. Ausente: o grupo é só leitura. */
  onPickComputer?: ((row: ComputerPickerRow) => void) | undefined;
  error?: string | undefined;
  /** O menu dos agentes; sem ele o botão do alvo não abre nada. */
  menu?: (AgentMenuProps & { onSelect: (key: string) => void }) | undefined;
  /** Há uma ficha por cima: a folha não responde a teclado nem toque, e o foco volta ao botão do agente quando ela sai. */
  covered?: boolean;
  /** Sem o "+" que leva a Provedores: sair da página perderia o que a pessoa está preenchendo por baixo. */
  staysOnPage?: boolean | undefined;
  /** Quem recebe o foco quando a folha sai; sem ele, quem o tinha quando ela abriu. */
  returnFocus?: RefObject<HTMLElement | null> | undefined;
  onChange: (asked: ModelSelection | null, memory: PickerMemory) => void;
  onToggleFavorite: (modelId: string) => void;
  onClose: () => void;
  /** O "+" leva a Provedores: além de fechar a folha, quem a abriu sai da frente da página (o painel do chat). */
  onLeave?: (() => void) | undefined;
}

/** A lista começa no alto, ou na linha do modelo escolhido se ele fica fora da vista. */
function showChosen(list: HTMLElement) {
  const row = list.querySelector<HTMLElement>('[data-model-row][aria-pressed="true"]')?.closest<HTMLElement>("[data-row]");
  const below = row && row.offsetTop + row.offsetHeight > list.clientHeight;
  list.scrollTop = below ? row.offsetTop - (list.clientHeight - row.offsetHeight) / 2 : 0;
}

export function ModelPickerSheet({
  id, target, options, privateProviders, asked, memory, conversation, favorites, computer, computerChosen, onPickComputer, error, menu, covered, staysOnPage, returnFocus, onChange, onToggleFavorite, onClose, onLeave,
}: PickerSheetProps) {
  const readOnly = useReadOnly();
  const { user } = useSessionState();
  const [query, setQuery] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [switched, setSwitched] = useState(false);
  const titleId = useId();
  const overlayRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const roleRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  /** A linha tocada e onde ela estava: o que cresce acima dela não a tira de debaixo do dedo. */
  const anchor = useRef<{ row: string; top: number } | null>(null);
  const focusChosen = useRef(false);
  /** A aba e o ponto em que a lista estava quando a busca começou, e se ela está na tela agora. */
  const searchedFrom = useRef("");
  const beforeSearch = useRef(0);
  const wasSearching = useRef(false);

  const companies = useMemo(() => allowedCompanies(options.companies, target.kind, privateProviders), [options, target.kind, privateProviders]);
  const chosen = asked ? findChoice(companies, asked)?.model.id : undefined;
  const blocks = useMemo(() => modelBlocks(companies, favorites), [companies, favorites]);
  const local = computerChosen ? { favorite: favorites.includes(computerFavoriteId(computerChosen)) } : null;
  /** A aba à mostra. Favoritar ou escolher não a troca; ela só muda pela faixa ou com outro alvo. */
  const [tab, setTab] = useState(() => openingBlock(blocks, asked, local));
  const searching = query.trim() !== "";
  const followed = conversation ? { sent: conversation, companies: options.companies } : null;
  const subtitle = pickerSubtitle(target.kind, asked, companies, followed);
  const control = effortControl({ kind: target.kind, asked, companies, memory, conversation: followed });
  const switches = pickerSwitches(target.kind, asked, companies);
  const starredComputer = favoriteComputerRows(computer, favorites);
  const tabs = blocks.map((item) => (item.id === FAVORITES_BLOCK ? { ...item, count: item.count + starredComputer.length } : item));
  // "Computador" vem logo depois dos favoritos.
  const strip: StripItem[] = computer
    ? [...tabs.slice(0, 1), { id: COMPUTER_BLOCK, name: COMPUTER_MODEL_TEXTS.pickerStrip, count: computer.rows.length }, ...tabs.slice(1)]
    : tabs;
  // Uma aba que sumiu (os computadores ainda não chegaram, um alvo que não aceita o provedor) dá lugar à de abertura.
  const current = strip.some((item) => item.id === tab) ? tab : openingBlock(blocks, asked);
  const block = tabs.find((item) => item.id === current);
  const total = strip.find((item) => item.id === current)?.count ?? 0;
  // A busca é só na aba à mostra; a faixa segue na tela, para trocar de aba sem perder o texto.
  const blockRows = blocks.find((item) => item.id === current)?.rows;
  const results = useMemo(() => (searching ? searchModels(blockRows ?? [], favorites, query) : null), [searching, blockRows, favorites, query]);
  const tabComputer = current === COMPUTER_BLOCK ? (computer?.rows ?? []) : current === FAVORITES_BLOCK ? starredComputer : [];
  const foundComputer = searching ? searchComputerRows(tabComputer, query) : [];

  // Com o teclado aberto (a busca), a folha fica acima dele e o esforço sai, para os resultados aparecerem.
  useKeyboardViewport(overlayRef, true);

  // O foco entra na folha e volta a quem a abriu; a página de trás não rola enquanto ela está na tela.
  useEffect(() => {
    const opener = returnFocus?.current ?? (document.activeElement as HTMLElement | null);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    sheetRef.current?.focus({ preventScroll: true });
    return () => {
      document.body.style.overflow = overflow;
      opener?.focus({ preventScroll: true });
    };
  }, [returnFocus]);

  const wasCovered = useRef(false);
  useEffect(() => {
    if (!covered && wasCovered.current) roleRef.current?.focus({ preventScroll: true });
    wasCovered.current = Boolean(covered);
  }, [covered]);

  // Outro alvo (pelo menu, ou um agente criado ou removido): busca limpa, a aba do modelo dele e o ícone se redesenha.
  const shownTarget = useRef(target.key);
  useLayoutEffect(() => {
    if (shownTarget.current === target.key) return;
    shownTarget.current = target.key;
    setQuery("");
    wasSearching.current = false;
    setTab(openingBlock(blocks, asked, local));
    setSwitched(true);
  }, [target.key, blocks, asked, local]);

  // Outra aba (ou outro alvo) começa no alto, ou na linha do modelo escolhido se ele fica fora da vista.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a aba e o alvo mudam o que o efeito acha na lista.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    // Nos resultados o zero é o pé da lista, onde está o melhor.
    if (searching) list.scrollTop = 0;
    else showChosen(list);
  }, [current, target.key]);

  // A linha tocada fica onde estava, e a lista volta da busca para o lugar dela.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    // A linha que tinha o foco saiu da lista (um favorito tirado): o foco segue dentro da folha.
    if (!covered && document.activeElement === document.body) sheetRef.current?.focus({ preventScroll: true });
    if (anchor.current) {
      const row = list.querySelector<HTMLElement>(`[data-row="${CSS.escape(anchor.current.row)}"]`);
      if (row) list.scrollTop = row.offsetTop - anchor.current.top;
      anchor.current = null;
    }
    if (searching) {
      wasSearching.current = true;
      return;
    }
    if (!wasSearching.current) return;
    // De volta da busca: a lista retoma o lugar dela.
    wasSearching.current = false;
    if (searchedFrom.current === current) list.scrollTop = beforeSearch.current;
    else showChosen(list);
    if (focusChosen.current) {
      focusChosen.current = false;
      const row = list.querySelector<HTMLElement>('[data-model-row][aria-pressed="true"]');
      row?.focus({ preventScroll: true });
      row?.scrollIntoView?.({ block: "nearest" });
    }
  });

  const closeMenu = useCallback(() => {
    setMenuOpen(false);
    roleRef.current?.focus();
  }, []);

  /** O Escape fecha só a camada de cima: o menu, o texto da busca, o campo, a folha. */
  const closeTopLayer = useCallback(() => {
    if (menuOpen) closeMenu();
    else if (query) setQuery("");
    else if (document.activeElement === searchRef.current) sheetRef.current?.focus();
    else onClose();
  }, [menuOpen, query, closeMenu, onClose]);

  // Com o foco perdido no corpo (um toque num texto solto), o Escape ainda chega.
  useEffect(() => {
    if (covered) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.target !== document.body) return;
      event.preventDefault();
      closeTopLayer();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [covered, closeTopLayer]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    // A folha é modal: o que se tecla nela não chega a quem está atrás.
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      closeTopLayer();
      return;
    }
    if (event.key !== "Tab") return;
    const stops = [...(sheetRef.current?.querySelectorAll<HTMLElement>("button, input, a[href]") ?? [])]
      .filter((element) => element.tabIndex >= 0 && !(element as HTMLButtonElement).disabled);
    const first = stops[0];
    const last = stops.at(-1);
    if (!first || !last) return;
    const at = document.activeElement;
    if (event.shiftKey && (at === first || at === sheetRef.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && at === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function keepRowInPlace(event: MouseEvent<HTMLDivElement>) {
    const row = (event.target as HTMLElement).closest<HTMLElement>("[data-row]");
    if (row?.dataset.row && listRef.current && !searching) anchor.current = { row: row.dataset.row, top: row.offsetTop - listRef.current.scrollTop };
  }

  const apply = (picked: Picked | undefined) => {
    if (picked) onChange(picked.asked, picked.memory);
    // Nada mudou: a linha guardada não pode puxar a rolagem num desenho futuro.
    else anchor.current = null;
  };

  function changeQuery(next: string) {
    if (!searching && next.trim() && listRef.current) {
      searchedFrom.current = current;
      beforeSearch.current = listRef.current.scrollTop;
    }
    setQuery(next);
  }

  function pick(model: CompanyModelDto) {
    // Na aba de um provedor a escolha é por ele, e a conexão pedida passa a ser essa.
    const through = block && block.id !== FAVORITES_BLOCK ? { ...memory, provider: block.id as ModelProvider } : memory;
    apply(chooseEntry(asked, model, companies, through));
    leaveSearch();
  }

  function pickComputer(row: ComputerPickerRow) {
    onPickComputer?.(row);
    leaveSearch();
  }

  /** Um resultado escolhido: a aba volta inteira, com o foco nele. */
  function leaveSearch() {
    if (!searching) return;
    setQuery("");
    focusChosen.current = true;
  }

  /** Um toque na faixa: a aba troca e o teclado segue pela faixa. */
  function showTab(id: string) {
    anchor.current = null;
    setTab(id);
  }

  function selectTarget(key: string) {
    closeMenu();
    if (key !== target.key) menu?.onSelect(key);
  }

  /** Fecha o menu antes, para a ficha devolver o foco ao botão do agente. */
  function fromMenu(run: () => void) {
    closeMenu();
    run();
  }

  const roleName = target.name || TEXTS.newAgent;

  return createPortal(
    // O toque fora fecha.
    // biome-ignore lint/a11y/noStaticElementInteractions: o teclado e o toque do diálogo sobem até aqui.
    <div
      ref={overlayRef}
      className={styles.overlay}
      data-model-sheet
      inert={covered || undefined}
      onKeyDown={onKeyDown}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div ref={sheetRef} id={id} role="dialog" aria-modal="true" aria-label={TEXTS.dialog} tabIndex={-1} className={styles.sheet} onClickCapture={keepRowInPlace}>
        <span className={styles.handle} aria-hidden />

        <div className={styles.header}>
          <button
            ref={roleRef}
            type="button"
            className={styles.role}
            disabled={!menu}
            aria-haspopup={menu ? "menu" : undefined}
            aria-expanded={menu ? menuOpen : undefined}
            aria-label={menu ? TEXTS.switchAgent(roleName) : roleName}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <span key={target.key} className={styles.roleIcon} data-draw={switched || undefined}>
              <AgentIcon icon={target.icon} size={26} />
            </span>
            {menu ? <ChevronDown className={styles.chevron} aria-hidden /> : null}
          </button>
          <div className={styles.titles} aria-live="polite">
            <h2 id={titleId} className={styles.title}>{pickerTitle(target)}</h2>
            <p className={styles.subtitle}>
              {subtitle.company ? <BrandMark mark={companyMark(subtitle.company)} size={16} /> : null}
              <span className={styles.modelName}>{subtitle.name}</span>
              {subtitle.note ? <span className={styles.note}>{`· ${subtitle.note}`}</span> : null}
            </p>
          </div>
          <button type="button" className={styles.close} aria-label={TEXTS.close} onClick={onClose}>
            <X aria-hidden />
          </button>
        </div>
        {error ? <p className={styles.error} role="alert">{error}</p> : null}

        <ProviderStrip
          items={strip}
          current={current}
          onPick={showTab}
          addHref={user && !readOnly && !staysOnPage ? modelSettingsHref(user.userId) : undefined}
          onLeave={() => {
            onClose();
            onLeave?.();
          }}
        />

        <ModelList
          listRef={listRef}
          block={block}
          computer={current === COMPUTER_BLOCK && !searching ? computer : null}
          starredComputer={searching ? foundComputer : current === FAVORITES_BLOCK ? starredComputer : undefined}
          computerChosen={computerChosen}
          onPickComputer={onPickComputer && pickComputer}
          results={results}
          options={options}
          asked={asked}
          favorites={favorites}
          // A conversa e o padrão da pessoa não têm o que seguir: não há como ficar sem modelo neles.
          follow={target.kind === "conversation" || target.kind === "default" ? undefined : {
            label: isRestricted(target.kind) ? TEXTS.appModel : TEXTS.followConversation,
            chosen: asked === null,
            onPick: () => onChange(null, memory),
          }}
          onPick={pick}
          onConnection={(connection) => {
            if (asked) apply(chooseConnection(asked, connection, companies, memory));
          }}
          onStar={onToggleFavorite}
        />

        <EffortPanel
          control={control}
          switches={switches}
          onLevel={(effort) => {
            if (asked) apply(chooseLevel(asked, effort, memory));
          }}
          onThink={(on) => {
            if (asked && chosen) apply(chooseThinking(asked, chosen, on, memory));
          }}
          onSwitch={(switchId, on) => {
            if (asked) apply(chooseSwitch(asked, switchId, on, memory));
          }}
        />

        <div className={styles.searchBar}>
          <label className={styles.search}>
            <Search aria-hidden />
            <input
              ref={searchRef}
              type="search"
              value={query}
              onChange={(event) => changeQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                const first = results?.[0];
                const local = foundComputer[0];
                if (first) pick(first.model);
                else if (local?.selectable && onPickComputer) pickComputer(local);
              }}
              placeholder={TEXTS.searchPlaceholder(total)}
              aria-label={TEXTS.search}
              autoComplete="off"
              enterKeyHint="search"
            />
            {results ? <span className={styles.count} role="status">{TEXTS.modelCount(results.length + foundComputer.length)}</span> : null}
            {query ? (
              <button
                type="button"
                className={styles.clear}
                aria-label={TEXTS.clearSearch}
                onClick={() => {
                  setQuery("");
                  searchRef.current?.focus();
                }}
              >
                <X aria-hidden />
              </button>
            ) : null}
          </label>
        </div>

        {menu && menuOpen ? (
          <AgentMenu
            groups={menu.groups}
            status={menu.status}
            onRetry={menu.onRetry}
            onCreate={() => fromMenu(menu.onCreate)}
            edit={menu.edit && { name: menu.edit.name, onEdit: () => fromMenu(menu.edit?.onEdit ?? (() => undefined)) }}
            current={target.key}
            onPick={selectTarget}
            onClose={closeMenu}
          />
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
