import { useEffect, useSyncExternalStore } from "react";
import type { FacetView } from "@/lib/filters/facets";

/**
 * O menu de opções da barra inferior (`components/shell/section-menu.tsx`) mora
 * no shell, mas quem sabe filtrar é a tela. Cada tela publica aqui o que o menu
 * dela mostra: as facetas (fileiras de fichas), a busca e a configuração. O estado
 * continua na tela; o menu só chama as funções que ela entrega.
 */

export type SectionId = "tasks" | "agenda" | "notes" | "threads";

/** Uma ficha de uma faceta: um valor que a tela sabe filtrar. */
export interface SectionFacetOption {
  id: string;
  label: string;
  selected: boolean;
  /** Com as outras escolhas, esta ficha não traria nada: ela aparece apagada. */
  empty: boolean;
  onToggle: () => void;
}

/** Uma fileira da gaveta: o nome da faceta e as fichas dela. */
export interface SectionFacet {
  id: string;
  label: string;
  options: SectionFacetOption[];
}

/** Liga as fileiras calculadas por `facetViews` à função da tela que marca e desmarca uma ficha. */
export function sectionFacets(views: readonly FacetView[], onToggle: (facetId: string, value: string) => void): SectionFacet[] {
  return views.map((view) => ({
    id: view.id,
    label: view.label,
    options: view.options.map((option) => ({ ...option, onToggle: () => onToggle(view.id, option.id) })),
  }));
}

export interface SectionChoice {
  label: string;
  selected: boolean;
  onPick: () => void;
}

/** Uma linha da configuração, aberta pela engrenagem. */
export type SectionSetting =
  | { kind: "segment"; label: string; options: SectionChoice[] }
  | { kind: "toggles"; label: string; options: SectionChoice[] }
  | { kind: "switch"; label: string; hint?: string; on: boolean; onToggle: () => void };

export interface SectionMenuModel {
  /** O número ao lado do nome da tela. */
  count?: number;
  /** De quantos as facetas tiraram `count`: com ele o título diz "4 de 18". */
  total?: number;
  facets: SectionFacet[];
  search?: { label: string; value: string; onChange: (value: string) => void };
  settings?: SectionSetting[];
  /** Há busca ou ficha escolhida: a aba ganha o ponto e o título, o "Limpar". */
  filtered: boolean;
  onClear?: () => void;
}

const models = new Map<SectionId, SectionMenuModel>();
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** A tela publica o menu dela a cada desenho e o retira ao sair. */
export function usePublishSectionMenu(section: SectionId, model: SectionMenuModel): void {
  useEffect(() => {
    models.set(section, model);
    emit();
  });
  useEffect(() => () => {
    models.delete(section);
    emit();
  }, [section]);
}

/** O menu que a tela desta seção publicou; `undefined` enquanto ela não está montada. */
export function useSectionMenu(section: SectionId): SectionMenuModel | undefined {
  return useSyncExternalStore(subscribe, () => models.get(section), () => undefined);
}
