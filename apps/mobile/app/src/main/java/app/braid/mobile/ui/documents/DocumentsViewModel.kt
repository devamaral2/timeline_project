package app.braid.mobile.ui.documents

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.artifact.Artifact
import app.braid.mobile.domain.artifact.ArtifactFilters
import app.braid.mobile.domain.artifact.ArtifactRepository
import app.braid.mobile.domain.artifact.afterBookmark
import app.braid.mobile.domain.artifact.artifactActor
import app.braid.mobile.domain.artifact.artifactCountLabel
import app.braid.mobile.domain.artifact.artifactFacetDefs
import app.braid.mobile.domain.executor.ViewMode
import app.braid.mobile.domain.executor.ViewModeRepository
import app.braid.mobile.domain.filters.FacetSelection
import app.braid.mobile.domain.filters.FacetView
import app.braid.mobile.domain.filters.facetSelectionCount
import app.braid.mobile.domain.filters.facetViews
import app.braid.mobile.domain.filters.filterByFacets
import app.braid.mobile.domain.swipe.Leaving
import app.braid.mobile.domain.swipe.placeLeaving
import app.braid.mobile.domain.swipe.showLeaving
import app.braid.mobile.domain.time.AppClock
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Instant
import javax.inject.Inject
import app.braid.mobile.domain.filters.toggleFacet as toggledFacet

/** Espera depois da última tecla antes de consultar a API pelo texto. */
const val SEARCH_DEBOUNCE_MS = 250L

const val FAILED_DOCUMENTS_PULL_NOTICE = "Não foi possível atualizar os artefatos. Tente novamente."

/** O aviso de um gesto que não gravou: o artefato volta ao que era. */
const val FAILED_BOOKMARK_NOTICE = "Não foi possível guardar a mudança em Salvos. Tente novamente."

/** Por que a lista está vazia: ainda não há artefato ou os filtros escondem todos. */
enum class EmptyKind { NoneYet, NothingFound }

/**
 * [artifacts] são os artefatos como a API os devolveu para a [search]; a escolha de executor separa aqui, na
 * tela, porque a API não filtra por dono, e as fichas da gaveta de filtros ([selection]) estreitam o que sobra.
 * [query] é o que está digitado e [search] o texto já lido (aparado e depois da espera).
 */
data class DocumentsUiState(
    val artifacts: List<Artifact>? = null,
    val failed: Boolean = false,
    val query: String = "",
    val search: String = "",
    val viewMode: ViewMode = ViewMode.Default,
    /** As fichas escolhidas na gaveta de filtros, por faceta. */
    val selection: FacetSelection = emptyMap(),
    /** O instante da última leitura: a faceta "Atualizado" mede os dias a partir dele. */
    val now: Instant = Instant.EPOCH,
    /** Há artefato na lista sem filtro: só então a busca do menu aparece. */
    val hasArtifacts: Boolean = false,
    /** Um puxar para recarregar está em curso: o indicador gira; as leituras automáticas não acendem isto. */
    val refreshing: Boolean = false,
    /** O aviso do puxar que falhou, com a lista mantida; some na próxima leitura que dá certo. */
    val refreshNotice: String? = null,
    /** O aviso do gesto de Salvos que não gravou; só o próximo gesto o apaga (uma leitura que dá certo não). */
    val bookmarkNotice: String? = null,
    /**
     * Os artefatos que um gesto está movendo, como eram ao soltar: ficam na posição de antes até a animação terminar, e a marca
     * de Salvos só muda quando a linha passa a mostrar o estado novo (a tela segue a animação, não a rede).
     */
    val leaving: Map<String, Leaving<Artifact>> = emptyMap(),
    /** Quantas vezes o gesto de cada artefato não gravou: só a linha que falhou se refaz (a chave dela), as outras seguem. */
    val retries: Map<String, Int> = emptyMap(),
) {
    /** O aviso à vista: o do gesto que não gravou vale mais que o do puxar. */
    val notice: String? get() = bookmarkNotice ?: refreshNotice

    /** Há ficha escolhida na gaveta de filtros. */
    val facetsOn: Boolean get() = facetSelectionCount(selection) > 0

    /** Quantos filtros estão ativos: as fichas e a busca; o ponto da aba e o "Limpar". */
    val activeFilters: Int get() = facetSelectionCount(selection) + (if (search.isNotEmpty()) 1 else 0)

    /** Os artefatos depois da escolha de executor: é de onde saem as fichas e o "de 18" do título. */
    val owned: List<Artifact>? =
        artifacts?.let { all -> viewMode.actor?.let { actor -> all.filter { artifactActor(it.type) == actor } } ?: all }

    private val facetDefs by lazy(LazyThreadSafetyMode.NONE) { artifactFacetDefs(now) }

    /** O que está à vista: os artefatos do executor, estreitados pelas fichas. */
    val shown: List<Artifact>? by lazy(LazyThreadSafetyMode.NONE) { owned?.let { filterByFacets(it, facetDefs, selection) } }

    /** As fileiras da gaveta, calculadas sobre [owned]. */
    val facetRows: List<FacetView> by lazy(LazyThreadSafetyMode.NONE) { facetViews(owned.orEmpty(), facetDefs, selection) }

    /** O que está à vista como a lista o vê: o artefato de saída vale o que era até a linha passar a mostrar o estado novo. */
    private val counted: List<Artifact> by lazy(LazyThreadSafetyMode.NONE) { showLeaving(shown.orEmpty(), leaving) { it.id } }

    /** A lista corrida, na ordem da API (a mais recente primeiro): o artefato de saída ainda aparece na posição de antes do gesto. */
    val placed: List<Artifact> by lazy(LazyThreadSafetyMode.NONE) { placeLeaving(shown.orEmpty(), leaving) { it.id } }

    /** O artefato que a linha desenha, por id: o de antes até a linha passar a mostrar o estado novo, depois o de agora. */
    val latest: Map<String, Artifact> by lazy(LazyThreadSafetyMode.NONE) { counted.associateBy { it.id } }

    /** A legenda no topo, como o de Tarefas: "Artefatos" até a lista chegar, depois a contagem ("0 artefatos", "1 artefato"). */
    val caption: String get() = shown?.let { artifactCountLabel(it.size) } ?: "Artefatos"

    /** Há busca ou ficha ativa: a aba ganha o ponto (a escolha de executor o shell soma). */
    val filtered: Boolean get() = activeFilters > 0

    val empty: EmptyKind? =
        if (shown?.isEmpty() !=
            true
        ) {
            null
        } else if (filtered || artifacts.orEmpty().isNotEmpty()) {
            EmptyKind.NothingFound
        } else {
            EmptyKind.NoneYet
        }
}

@HiltViewModel
class DocumentsViewModel
    @Inject
    constructor(
        private val artifacts: ArtifactRepository,
        private val modes: ViewModeRepository,
        private val clock: AppClock,
    ) : ViewModel() {
        private val mutableState = MutableStateFlow(DocumentsUiState(now = clock.now()))
        val state: StateFlow<DocumentsUiState> = mutableState.asStateFlow()

        private var loadJob: Job? = null
        private var debounceJob: Job? = null

        /** A última gravação de Salvos de cada artefato: a seguinte espera por ela, para o servidor ver os gestos na ordem. */
        private val bookmarkWrites = mutableMapOf<String, Job>()

        /** A ficha da última gravação de cada artefato: só quem a tem pode desfazer, avisar ou limpar. */
        private val latestBookmark = mutableMapOf<String, Int>()
        private var bookmarkTokens = 0

        /** Conta as leituras da lista e os fins de gravação, na ordem em que aconteceram: diz quem veio depois de quem. */
        private var sequence = 0

        /** Quando cada artefato teve a última gravação de Salvos terminada (deu certo ou foi recusada), na [sequence]. */
        private val bookmarkSettledAt = mutableMapOf<String, Int>()

        /** A marca de Salvos que o servidor confirmou por último em cada artefato com gravação em curso. */
        private val confirmedBookmarks = mutableMapOf<String, Instant?>()

        init {
            viewModelScope.launch { modes.mode.collect { mode -> mutableState.update { it.copy(viewMode = mode) } } }
            load(silent = false)
        }

        /** O texto da busca do menu: a leitura espera 250 ms depois da última tecla. */
        fun search(text: String) {
            mutableState.update { it.copy(query = text) }
            debounceJob?.cancel()
            debounceJob =
                viewModelScope.launch {
                    delay(SEARCH_DEBOUNCE_MS)
                    val trimmed = text.trim()
                    if (trimmed != mutableState.value.search) {
                        mutableState.update { it.copy(search = trimmed) }
                        load(silent = true)
                    }
                }
        }

        /** Marca ou desmarca uma ficha da gaveta de filtros. Estreita o que a leitura trouxe: não lê nada da rede. */
        fun toggleFacet(
            facetId: String,
            value: String,
        ) = mutableState.update { it.copy(selection = toggledFacet(it.selection, facetId, value)) }

        /** "Limpar": apaga a busca e as fichas; o executor volta ao padrão pelo botão do menu, que é do shell. */
        fun clearFilters() {
            debounceJob?.cancel()
            val hadSearch = mutableState.value.search.isNotEmpty()
            mutableState.update { it.copy(query = "", search = "", selection = emptyMap()) }
            if (hadSearch) load(silent = true)
        }

        fun retry() = load(silent = false)

        /**
         * Ao soltar o gesto da linha (ADR 0048): a gravação parte já, e o artefato fica guardado como era, na posição de antes,
         * até a animação terminar ([bookmarkLeave]). As gravações do mesmo artefato andam uma de cada vez, na ordem dos gestos, e
         * cada uma leva uma ficha: só a última ficha do artefato mexe na lista, no aviso e na linha. Se o servidor recusa, volta
         * só a marca de Salvos, ao último valor que o servidor confirmou.
         */
        fun bookmarkCommit(
            artifactId: String,
            bookmarked: Boolean,
        ) {
            val before = mutableState.value.artifacts?.firstOrNull { it.id == artifactId } ?: return
            val previous = bookmarkWrites[artifactId]
            // Sem gravação em curso, o que a lista mostra é o que o servidor confirmou.
            if (previous == null) confirmedBookmarks[artifactId] = before.bookmarkedAt
            val token = ++bookmarkTokens
            latestBookmark[artifactId] = token
            mutableState.update {
                it.copy(
                    leaving = it.leaving + (artifactId to (it.leaving[artifactId] ?: Leaving(before))),
                    bookmarkNotice = null,
                )
            }
            val write =
                viewModelScope.launch {
                    previous?.join()
                    try {
                        artifacts.setBookmark(artifactId, bookmarked)
                        bookmarkSaved(artifactId, token, bookmarked)
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (_: Exception) {
                        bookmarkRefused(artifactId, token)
                    }
                }
            bookmarkWrites[artifactId] = write
            write.invokeOnCompletion { if (bookmarkWrites[artifactId] === write) bookmarkWrites.remove(artifactId) }
        }

        /**
         * O servidor gravou: o valor confirmado passa a ser o do gesto (a API não devolve o instante; salvar o que já está salvo
         * o mantém). Se a gravação ainda é a última do artefato, a lista de agora o recebe, e uma leitura que chegou no meio com a
         * marca velha fica reconciliada.
         */
        private fun bookmarkSaved(
            artifactId: String,
            token: Int,
            bookmarked: Boolean,
        ) {
            bookmarkSettledAt[artifactId] = ++sequence
            val confirmed = if (bookmarked) confirmedBookmarks[artifactId] ?: clock.now() else null
            confirmedBookmarks[artifactId] = confirmed
            if (latestBookmark[artifactId] != token) return
            mutableState.update { state ->
                state.copy(artifacts = state.artifacts?.map { if (it.id == artifactId) it.copy(bookmarkedAt = confirmed) else it })
            }
        }

        /**
         * O servidor recusou. Só a gravação que ainda é a última do artefato desfaz: a marca volta ao último valor confirmado, o resto
         * do artefato fica como a última leitura trouxe; a linha sai de saída, se refaz e o aviso aparece. Uma gravação já
         * substituída por outro gesto não mexe em nada.
         */
        private fun bookmarkRefused(
            artifactId: String,
            token: Int,
        ) {
            bookmarkSettledAt[artifactId] = ++sequence
            if (latestBookmark[artifactId] != token) return
            val confirmed = confirmedBookmarks[artifactId]
            mutableState.update { state ->
                state.copy(
                    artifacts = state.artifacts?.map { if (it.id == artifactId) it.copy(bookmarkedAt = confirmed) else it },
                    leaving = state.leaving - artifactId,
                    retries = state.retries + (artifactId to (state.retries[artifactId] ?: 0) + 1),
                    bookmarkNotice = FAILED_BOOKMARK_NOTICE,
                )
            }
        }

        /**
         * A linha passou a mostrar o estado novo: a marca de Salvos passa a acompanhá-lo.
         */
        fun bookmarkChange(
            artifactId: String,
            bookmarked: Boolean,
        ) {
            if (mutableState.value.leaving[artifactId] == null) return
            applyBookmark(artifactId, bookmarked)
            mutableState.update {
                val entry = it.leaving[artifactId]
                it.copy(
                    leaving = if (entry == null) it.leaving else it.leaving + (artifactId to entry.copy(shown = true)),
                )
            }
        }

        /** A linha terminou de sair: daqui em diante o artefato mora onde o estado novo o põe. */
        fun bookmarkLeave(artifactId: String) {
            mutableState.update { it.copy(leaving = it.leaving - artifactId) }
        }

        private fun applyBookmark(
            artifactId: String,
            bookmarked: Boolean,
        ) {
            val now = clock.now()
            mutableState.update { state ->
                state.copy(artifacts = state.artifacts?.map { if (it.id == artifactId) afterBookmark(it, bookmarked, now) else it })
            }
        }

        /**
         * O puxar para recarregar: relê a lista com a busca de agora sem o esqueleto, e o indicador gira até a leitura
         * acabar. Falha mantém a lista e avisa. Não faz nada na primeira leitura nem com outro puxar em curso; no erro
         * da primeira leitura serve de "Tentar de novo".
         */
        fun pull() {
            val current = mutableState.value
            if (current.refreshing || (current.artifacts == null && !current.failed)) return
            mutableState.update { it.copy(refreshing = true) }
            load(silent = true)
        }

        /** Ao voltar à tela os artefatos podem ter mudado (o chat, o agente): relê sem trocar a lista pelo esqueleto. */
        fun onResume() = load(silent = true)

        /**
         * Uma leitura que partiu antes de uma gravação de Salvos terminar (ou com ela ainda em curso) não sabe o que o servidor
         * gravou: ali a marca fica a da lista de agora e o resto do artefato vem da leitura. Uma leitura que partiu depois da
         * gravação traz a marca certa e vale inteira.
         */
        private fun keepingLocalBookmarks(
            read: List<Artifact>,
            current: List<Artifact>?,
            startedAt: Int,
        ): List<Artifact> {
            if (current == null) return read
            val local = current.associateBy { it.id }
            return read.map { item ->
                val mine = local[item.id]
                val overlaps = bookmarkWrites.containsKey(item.id) || (bookmarkSettledAt[item.id] ?: 0) > startedAt
                if (mine != null && overlaps) item.copy(bookmarkedAt = mine.bookmarkedAt) else item
            }
        }

        private fun load(silent: Boolean) {
            loadJob?.cancel()
            mutableState.update {
                when {
                    // Uma leitura com esqueleto assume o lugar de um puxar em curso e o encerra.
                    !silent -> it.copy(artifacts = null, failed = false, refreshing = false)
                    // Um puxar mantém o erro na tela até a leitura voltar.
                    it.refreshing -> it
                    else -> it.copy(failed = false)
                }
            }
            val search = mutableState.value.search
            val startedAt = ++sequence
            loadJob =
                viewModelScope.launch {
                    try {
                        val read = artifacts.list(ArtifactFilters(query = search.ifEmpty { null }))
                        mutableState.update {
                            // As opções (a legenda do menu) vêm da lista sem filtro, para não sumirem quando a busca estreita o resultado.
                            it.copy(
                                artifacts = keepingLocalBookmarks(read, it.artifacts, startedAt),
                                now = clock.now(),
                                hasArtifacts = if (search.isEmpty()) read.isNotEmpty() else it.hasArtifacts,
                                failed = false,
                                refreshing = false,
                                // Só o aviso do puxar some aqui: o do gesto que não gravou fica até o próximo gesto.
                                refreshNotice = null,
                            )
                        }
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (failure: Exception) {
                        // Um puxar que falha deixa a lista e avisa; no erro da primeira leitura o erro já está na tela.
                        mutableState.update {
                            if (it.refreshing && !it.failed) {
                                it.copy(refreshing = false, refreshNotice = FAILED_DOCUMENTS_PULL_NOTICE)
                            } else {
                                it.copy(failed = true, refreshing = false)
                            }
                        }
                    }
                }
        }
    }
