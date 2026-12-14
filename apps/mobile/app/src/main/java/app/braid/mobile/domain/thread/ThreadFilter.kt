package app.braid.mobile.domain.thread

import app.braid.mobile.domain.filters.FacetDef
import app.braid.mobile.domain.filters.FacetSelection
import app.braid.mobile.domain.filters.facetSelectionCount
import app.braid.mobile.domain.filters.filterByFacets

/*
 * O filtro da lista de threads (`ThreadFilter`, `threadFacetDefs` e `filterThreads` de `apps/web/src/lib/threads/thread-groups.ts`):
 * a busca por título e as fichas de projeto da gaveta de filtros. A faixa Em andamento não passa por ele.
 */

/** A busca e as fichas escolhidas na gaveta (só a faceta `project`, por id). Sem escolha, todos os projetos. */
data class ThreadFilter(
    val query: String = "",
    val selection: FacetSelection = emptyMap(),
) {
    /** Há busca (que não seja só espaço) ou ficha escolhida. */
    val active: Boolean get() = query.isNotBlank() || facetSelectionCount(selection) > 0
}

/** As facetas da gaveta da lista de threads: o Projeto, uma ficha por projeto (o nome vem de [projectNames]). */
fun threadFacetDefs(projectNames: Map<String, String>): List<FacetDef<Thread>> =
    listOf(
        FacetDef(
            id = "project",
            label = "Projeto",
            valuesOf = { listOf(it.projectId) },
            labelOf = { projectNames[it] ?: it },
        ),
    )

/** A busca olha o título e o nome do projeto; as fichas de projeto somam entre si e estreitam junto com a busca. */
fun filterThreads(
    threads: List<Thread>,
    filter: ThreadFilter,
    projectNames: Map<String, String>,
): List<Thread> {
    val query = filter.query.trim().lowercase()
    val narrowed = filterByFacets(threads, threadFacetDefs(projectNames), filter.selection)
    if (query.isEmpty()) return narrowed
    return narrowed.filter { "${it.title.orEmpty()} ${projectNames[it.projectId].orEmpty()}".lowercase().contains(query) }
}
