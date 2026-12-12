"use client";

import { ChevronDown, ChevronLeft, Search, X } from "lucide-react";
import { type CSSProperties, type PointerEvent, useEffect, useRef, useState } from "react";
import { useViewMode, writeViewMode } from "@/lib/tasks/view-mode";
import { useReadOnly } from "@/lib/session/read-only-store";
import { type SectionFacet, type SectionId, useSectionMenu } from "@/lib/navigation/section-menu";
import styles from "./section-menu.module.css";
import { KEYBOARD_MIN_PX } from "./use-keyboard-viewport";
import { motion } from "@repo/theme";

/** A ordem da cascata: o que está mais perto do polegar sobe primeiro. */
function TwoLineSliders() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M3 8h7M14 8h7M14 6v4" />
      <path d="M3 16h7M14 16h7M10 14v4" />
    </svg>
  );
}

const step = (value: number) => ({ "--s": value }) as CSSProperties;

/** Tela de toque: é onde o teclado sobe na frente da gaveta e a busca precisa do modo compacto. */
function hasTouchKeyboard(): boolean {
  if (typeof window === "undefined") return false;
  return window.navigator.maxTouchPoints > 0 || (typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches);
}

/** Tocar num botão da gaveta não tira o foco do campo: o teclado continua aberto. */
const keepFocus = (event: PointerEvent) => event.preventDefault();

/**
 * O menu de opções da barra inferior: tocar na aba já selecionada faz a barra
 * crescer para cima com o nome da tela, "Limpar", a engrenagem, as facetas e a
 * busca logo acima das abas. Cada faceta é uma fileira de fichas, e as escolhas
 * se combinam: dentro de uma faceta somam, entre facetas restringem. A primeira
 * fileira, "Quem" (Você, Agentes), é do shell: é o modo de visualização, o mesmo
 * nas três telas, e começa com as duas fichas marcadas; as outras vêm da tela
 * (`lib/navigation/section-menu.ts`). Quando as fichas não cabem na largura, todas
 * as fileiras rolam de lado juntas, e só os nomes das facetas ficam parados.
 * Marcar uma ficha não fecha o menu, para a pessoa combinar várias; a
 * engrenagem troca o corpo pela configuração.
 *
 * Na tela de toque, tocar no campo de busca põe a gaveta no modo de busca: ela
 * fica só com os filtros escolhidos (cada um sai ao toque) e, embaixo deles, o
 * campo, e sobe para cima do teclado (`shell.module.css`, `[data-keyboard]`). O
 * botão ao lado do campo recolhe o teclado e a gaveta volta inteira; fechar o
 * teclado por ele mesmo, de qualquer jeito que o teclado ofereça, faz o mesmo.
 */
export function SectionMenu({ id, section, title, open, onClose, structuredSettings = false }: { id: string; section: SectionId; title: string; open: boolean; onClose: () => void; structuredSettings?: boolean }) {
  const model = useSectionMenu(section);
  const viewMode = useViewMode();
  // Quem visita pelo link só tem o conteúdo da pessoa: a fileira "Quem" não se aplica.
  const readOnly = useReadOnly();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const settings = model?.settings ?? [];

  // Menu fechado não fica com o campo em foco nem com o teclado aberto.
  useEffect(() => {
    if (!open) inputRef.current?.blur();
  }, [open]);

  // O teclado que subiu e desceu (pelo voltar do sistema ou pela tecla dele) leva o foco junto: a gaveta volta inteira.
  // A altura de partida é a de antes de ele subir, para valer também no navegador que encolhe a página com o teclado.
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!searching || !viewport) return;
    const full = Math.max(window.innerHeight, viewport.height);
    let seen = false;
    function check() {
      if (!viewport) return;
      if (full - viewport.height >= KEYBOARD_MIN_PX) seen = true;
      else if (seen) inputRef.current?.blur();
    }
    viewport.addEventListener("resize", check);
    return () => viewport.removeEventListener("resize", check);
  }, [searching]);

  // A configuração só volta ao início depois de a barra fechar, para não trocar de corpo no meio da saída.
  useEffect(() => {
    if (open) return;
    const timer = window.setTimeout(() => setSettingsOpen(false), motion.menuSettle);
    return () => window.clearTimeout(timer);
  }, [open]);

  // O padrão são os dois marcados. Com os dois, tocar numa ficha a desmarca e fica a outra; com um só, qualquer toque
  // devolve os dois (ninguém marcado não existe).
  // "Quem" só existe nos artefatos (os seus e os dos agentes): a agenda e as tarefas são só da pessoa (o que o agente faz
  // mora nas execuções).
  const hasWho = !readOnly && section === "notes";
  const narrowedWho = hasWho && viewMode.id !== "all";
  const pickWho = (other: "human" | "agent") => () => writeViewMode(narrowedWho ? "all" : other);
  const who: SectionFacet = {
    id: "who",
    label: "Quem",
    options: [
      { id: "human", label: "Você", selected: viewMode.id !== "agent", empty: false, onToggle: pickWho("agent") },
      { id: "agent", label: "Agentes", selected: viewMode.id !== "human", empty: false, onToggle: pickWho("human") },
    ],
  };
  /** Se a faceta está estreitando a lista: o padrão de "Quem" tem fichas marcadas e não filtra nada. */
  const narrows = (facet: SectionFacet) => (facet === who ? narrowedWho : facet.options.some((option) => option.selected));
  const facets = [...(hasWho ? [who] : []), ...(model?.facets ?? [])];
  const chosen = facets.filter(narrows).flatMap((facet) => facet.options.filter((option) => option.selected).map((option) => ({ key: `${facet.id}:${option.id}`, option })));
  const filtered = Boolean(model?.filtered) || narrowedWho;

  function clear() {
    model?.onClear?.();
    if (hasWho) writeViewMode("all");
  }

  const lower = title.toLocaleLowerCase("pt-BR");
  const count = model?.count === undefined ? null : model.total === undefined ? String(model.count) : `${model.count} de ${model.total}`;
  let index = 0;
  const cascade = () => step(Math.max(1, 6 - index++));

  return (
    <section id={id} className={styles.menu} data-open={open ? "" : undefined} data-searching={searching ? "" : undefined} data-structured-settings={structuredSettings ? "" : undefined} aria-label={`Opções de ${lower}`} aria-hidden={!open}>
      <div className={styles.inner}>
        <div className={styles.pad}>
          <div className={`${styles.head} ${styles.st}`} style={step(7)} hidden={searching}>
            {settingsOpen && structuredSettings ? (
              <>
                <button type="button" className={styles.back} aria-label="Voltar para os filtros" onClick={() => setSettingsOpen(false)}><ChevronLeft aria-hidden /></button>
                <h2 className={styles.settingsTitle}>Configurar {lower}</h2>
              </>
            ) : settingsOpen ? (
              <button type="button" className={styles.back} onClick={() => setSettingsOpen(false)}><ChevronLeft aria-hidden />Configurar {lower}</button>
            ) : (
              <h2 className={styles.title}>{title}{count !== null ? <span>{count}</span> : null}</h2>
            )}
            {filtered && !settingsOpen ? <button type="button" className={styles.clear} aria-label="Limpar filtros" onClick={clear}>Limpar</button> : null}
            {settings.length > 0 ? (
              <button type="button" className={styles.gear} aria-pressed={settingsOpen} aria-label={settingsOpen ? "Fechar configuração" : `Configurar ${lower}`} onClick={() => setSettingsOpen((current) => !current)}><TwoLineSliders /></button>
            ) : null}
          </div>

          {settingsOpen ? (
            <div className={`${styles.pane} ${styles.settingsPane}`} key="settings">
              {settings.map((setting) => {
                if (setting.kind === "switch") {
                  return structuredSettings ? (
                    <div key={setting.label} className={styles.switchSetting}>
                      <p className={styles.label}>{setting.label}</p>
                      <button type="button" role="switch" aria-label={setting.label} aria-checked={setting.on} className={styles.switchOption} onClick={setting.onToggle}>
                        <span className={styles.switch} aria-hidden><i /></span>
                        {setting.hint ? <span className={styles.optionText}><small>{setting.hint}</small></span> : null}
                      </button>
                    </div>
                  ) : (
                    <button key={setting.label} type="button" role="switch" aria-checked={setting.on} className={styles.option} onClick={setting.onToggle}>
                      <span className={styles.optionText}>{setting.label}{setting.hint ? <small>{setting.hint}</small> : null}</span>
                      <span className={styles.switch} aria-hidden><i /></span>
                    </button>
                  );
                }
                return (
                  <div key={setting.label}>
                    <p className={styles.label}>{setting.label}</p>
                    <fieldset className={setting.kind === "segment" ? styles.segment : styles.toggles} aria-label={setting.label}>
                      {setting.options.map((choice) => (
                        <button key={choice.label} type="button" aria-pressed={choice.selected} onClick={choice.onPick}>{choice.label}</button>
                      ))}
                    </fieldset>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className={styles.pane} key="main">
              {searching && chosen.length > 0 ? (
                <fieldset className={styles.chosen} aria-label="Filtros escolhidos">
                  {chosen.map(({ key, option }) => (
                    <button key={key} type="button" className={styles.chip} aria-pressed aria-label={`Tirar ${option.label}`} onPointerDown={keepFocus} onClick={option.onToggle}>{option.label}<X aria-hidden /></button>
                  ))}
                </fieldset>
              ) : null}
              <div className={styles.facets} hidden={searching}>
                <div className={styles.track}>
                  {facets.map((facet) => {
                    const labelId = `${id}-${facet.id}`;
                    return (
                      <fieldset key={facet.id} aria-labelledby={labelId} className={`${styles.facet} ${styles.st}`} style={cascade()}>
                        <span id={labelId} className={styles.facetLabel} data-on={narrows(facet) ? "" : undefined}>{facet.label}</span>
                        <div className={styles.rail}>
                          {facet.options.map((option) => (
                            <button key={option.id} type="button" className={styles.chip} aria-pressed={option.selected} data-empty={option.empty ? "" : undefined} onClick={option.onToggle}>{option.label}</button>
                          ))}
                        </div>
                      </fieldset>
                    );
                  })}
                </div>
              </div>
              {model?.search ? (
                <div className={`${styles.searchRow} ${styles.st}`} style={step(0)}>
                  <label className={styles.field}>
                    <Search aria-hidden />
                    <input
                      ref={inputRef}
                      type="search"
                      enterKeyHint="search"
                      aria-label={model.search.label}
                      placeholder={model.search.label}
                      value={model.search.value}
                      onChange={(event) => model.search?.onChange(event.target.value)}
                      onFocus={() => setSearching(hasTouchKeyboard())}
                      onBlur={() => setSearching(false)}
                      onKeyDown={(event) => { if (event.key === "Enter") onClose(); }}
                    />
                  </label>
                  {searching ? (
                    <button type="button" className={styles.hide} aria-label="Recolher o teclado" onPointerDown={keepFocus} onClick={() => inputRef.current?.blur()}><ChevronDown aria-hidden /></button>
                  ) : null}
                </div>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
