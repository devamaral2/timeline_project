package app.braid.mobile.domain.filters

import java.text.Collator
import java.util.Locale

/*
 * Port de `apps/web/src/lib/filters/facets.ts`: as facetas da gaveta de filtros (o menu da barra inferior). Cada faceta
 * é uma fileira de fichas. Dentro de uma faceta as escolhas somam (uma ou outra); entre facetas, restringem (uma e
 * outra). Funções puras, conferidas contra as fixtures geradas pelas funções TS (`FacetsFixturesTest`).
 */

class FacetDef<T>(
    val id: String,
    val label: String,
    /** Os valores do item nesta faceta. Ele passa quando tem ao menos um dos escolhidos. */
    val valuesOf: (T) -> List<String>,
    /** O texto da ficha de um valor. */
    val labelOf: (String) -> String,
    /** A ordem fixa das fichas. Valor fora dela vai depois, do mais usado para o menos usado; sem ela, todos vão por uso. */
    val order: List<String>? = null,
)

/** O que está escolhido, por faceta. Faceta sem escolha não tem chave. */
typealias FacetSelection = Map<String, List<String>>

data class FacetOptionView(
    val id: String,
    val label: String,
    val selected: Boolean,
    /** Com as outras escolhas, esta ficha não traria nada: ela aparece apagada, e ainda pode ser tocada. */
    val empty: Boolean,
)

data class FacetView(
    val id: String,
    val label: String,
    val options: List<FacetOptionView>,
)

/** Marca ou desmarca um valor. A faceta que fica sem escolha sai do mapa. */
fun toggleFacet(
    selection: FacetSelection,
    facetId: String,
    value: String,
): FacetSelection {
    val current = selection[facetId].orEmpty()
    val next = if (value in current) current.filter { it != value } else current + value
    val rest = selection.filterKeys { it != facetId }
    return if (next.isNotEmpty()) rest + (facetId to next) else rest
}

/** Quantas facetas têm escolha. */
fun facetSelectionCount(selection: FacetSelection): Int = selection.values.count { it.isNotEmpty() }

/** Se o item passa em todas as facetas com escolha. [skip] deixa uma de fora, para medir o que ela mesma traria. */
fun <T> passesFacets(
    item: T,
    defs: List<FacetDef<T>>,
    selection: FacetSelection,
    skip: String? = null,
): Boolean =
    defs.all { def ->
        val chosen = selection[def.id].orEmpty()
        if (def.id == skip || chosen.isEmpty()) {
            true
        } else {
            val values = def.valuesOf(item)
            chosen.any { it in values }
        }
    }

fun <T> filterByFacets(
    items: List<T>,
    defs: List<FacetDef<T>>,
    selection: FacetSelection,
): List<T> = if (facetSelectionCount(selection) == 0) items.toList() else items.filter { passesFacets(it, defs, selection) }

/**
 * As fileiras da gaveta. As fichas de uma faceta são os valores que aparecem em [items] (a lista antes das facetas),
 * mais os escolhidos que não aparecem mais, para a pessoa poder desmarcá-los. A faceta sem ficha não é desenhada.
 */
fun <T> facetViews(
    items: List<T>,
    defs: List<FacetDef<T>>,
    selection: FacetSelection,
): List<FacetView> {
    val collator = Collator.getInstance(Locale.forLanguageTag("pt-BR"))
    val views = mutableListOf<FacetView>()
    for (def in defs) {
        val chosen = selection[def.id].orEmpty()
        val uses = LinkedHashMap<String, Int>()
        for (item in items) for (value in def.valuesOf(item)) uses[value] = (uses[value] ?: 0) + 1
        for (value in chosen) if (value !in uses) uses[value] = 0
        if (uses.isEmpty()) continue

        // O que cada ficha traria: os valores de quem passa nas outras facetas.
        val live = HashSet<String>()
        for (item in items) {
            if (passesFacets(item, defs, selection, def.id)) live.addAll(def.valuesOf(item))
        }

        fun rank(value: String): Int {
            val index = def.order?.indexOf(value) ?: -1
            return if (index == -1) Int.MAX_VALUE else index
        }
        val ids =
            uses.keys.sortedWith(
                compareBy<String> { rank(it) }
                    .thenComparator { left, right -> uses.getValue(right).compareTo(uses.getValue(left)) }
                    .thenComparator { left, right -> collator.compare(def.labelOf(left), def.labelOf(right)) },
            )
        views +=
            FacetView(
                id = def.id,
                label = def.label,
                options =
                    ids.map { id ->
                        val selected = id in chosen
                        FacetOptionView(id, def.labelOf(id), selected, empty = !selected && id !in live)
                    },
            )
    }
    return views
}
