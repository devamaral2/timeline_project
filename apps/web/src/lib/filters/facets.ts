/**
 * As facetas da gaveta de filtros (o menu da barra inferior): Status, Tipo, Projeto, Tag e as demais. Cada faceta é
 * uma fileira de fichas. Dentro de uma faceta as escolhas somam (uma ou outra); entre facetas, restringem (uma e
 * outra). Funções puras, sem rede: a tela lê a lista da API e a estreita aqui, e o Android copia a regra linha a linha.
 */

export interface FacetDef<T> {
  id: string;
  label: string;
  /** Os valores do item nesta faceta. Ele passa quando tem ao menos um dos escolhidos. */
  valuesOf: (item: T) => readonly string[];
  /** O texto da ficha de um valor. */
  labelOf: (value: string) => string;
  /** A ordem fixa das fichas. Valor fora dela vai depois, do mais usado para o menos usado; sem ela, todos vão por uso. */
  order?: readonly string[];
}

/** O que está escolhido, por faceta. Faceta sem escolha não tem chave. */
export type FacetSelection = Readonly<Record<string, readonly string[]>>;

export interface FacetOptionView {
  id: string;
  label: string;
  selected: boolean;
  /** Com as outras escolhas, esta ficha não traria nada: ela aparece apagada, e ainda pode ser tocada. */
  empty: boolean;
}

export interface FacetView {
  id: string;
  label: string;
  options: FacetOptionView[];
}

/** Marca ou desmarca um valor. A faceta que fica sem escolha sai do objeto. */
export function toggleFacet(selection: FacetSelection, facetId: string, value: string): FacetSelection {
  const current = selection[facetId] ?? [];
  const next = current.includes(value) ? current.filter((item) => item !== value) : [...current, value];
  const { [facetId]: _removed, ...rest } = selection;
  return next.length > 0 ? { ...rest, [facetId]: next } : rest;
}

/** Quantas facetas têm escolha. */
export function facetSelectionCount(selection: FacetSelection): number {
  return Object.values(selection).filter((values) => values.length > 0).length;
}

/** Se o item passa em todas as facetas com escolha. `skip` deixa uma de fora, para medir o que ela mesma traria. */
export function passesFacets<T>(item: T, defs: readonly FacetDef<T>[], selection: FacetSelection, skip?: string): boolean {
  return defs.every((def) => {
    const chosen = selection[def.id] ?? [];
    if (def.id === skip || chosen.length === 0) return true;
    const values = def.valuesOf(item);
    return chosen.some((value) => values.includes(value));
  });
}

export function filterByFacets<T>(items: readonly T[], defs: readonly FacetDef<T>[], selection: FacetSelection): T[] {
  return facetSelectionCount(selection) === 0 ? [...items] : items.filter((item) => passesFacets(item, defs, selection));
}

/**
 * As fileiras da gaveta. As fichas de uma faceta são os valores que aparecem em `items` (a lista antes das facetas),
 * mais os escolhidos que não aparecem mais, para a pessoa poder desmarcá-los. A faceta sem ficha não é desenhada.
 */
export function facetViews<T>(items: readonly T[], defs: readonly FacetDef<T>[], selection: FacetSelection): FacetView[] {
  const views: FacetView[] = [];
  for (const def of defs) {
    const chosen = selection[def.id] ?? [];
    const uses = new Map<string, number>();
    for (const item of items) for (const value of def.valuesOf(item)) uses.set(value, (uses.get(value) ?? 0) + 1);
    for (const value of chosen) if (!uses.has(value)) uses.set(value, 0);
    if (uses.size === 0) continue;

    // O que cada ficha traria: os valores de quem passa nas outras facetas.
    const live = new Set<string>();
    for (const item of items) {
      if (passesFacets(item, defs, selection, def.id)) for (const value of def.valuesOf(item)) live.add(value);
    }

    const rank = (value: string) => {
      const index = def.order ? def.order.indexOf(value) : -1;
      return index === -1 ? Number.MAX_SAFE_INTEGER : index;
    };
    const ids = [...uses.keys()].sort(
      (left, right) =>
        rank(left) - rank(right) ||
        (uses.get(right) ?? 0) - (uses.get(left) ?? 0) ||
        def.labelOf(left).localeCompare(def.labelOf(right), "pt-BR"),
    );
    views.push({
      id: def.id,
      label: def.label,
      options: ids.map((id) => {
        const selected = chosen.includes(id);
        return { id, label: def.labelOf(id), selected, empty: !selected && !live.has(id) };
      }),
    });
  }
  return views;
}
